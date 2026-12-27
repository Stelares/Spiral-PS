/**
 * Discord/social id hashing migration (audit 2026-12-26 §2.2, §2.6 item 6).
 *
 * v2_discord_* tables and v2_social_passes stored Discord guild/user/role
 * ids and the social provider_user_id in plaintext — a database leak
 * exposes the wallet <-> Discord <-> handle graph. The fix (implemented
 * in lib/discord.ts, lib/social.ts, lib/plans.ts, lib/stripe.ts):
 * every lookup and uniqueness check runs against a *_hash column
 * (discordDbHash — full SHA-256, scope "spiral-db:discord:*"), and
 * the id columns themselves hold AES-256-GCM ciphertext from
 * encryptField (the same in-place pattern as
 * v2_stripe_orders.customer_email since P2-5). Raw ids MUST stay
 * recoverable: the Discord REST API only accepts real guild/user/role
 * ids, and the social score decodes account age from the raw
 * snowflake — so this is hash-for-lookup + encrypted-at-rest, never
 * hash-only.
 *
 * This script moves EXISTING rows to the new format. It is idempotent:
 * every step only touches rows that still need it, and re-running it
 * is a no-op once the migration is complete. It never touches SPIRXA
 * and never deploys anything.
 *
 * Run order (see docs/plan-hash-discord-ids.md for the full runbook):
 *   1. bun scripts/migrate-hash-discord-ids.ts --dry-run     (report only)
 *   2. bun scripts/migrate-hash-discord-ids.ts --hash-only --yes
 *      (fills *_hash from the plaintext ids; old code keeps working)
 *   3. Deploy the new code.
 *   4. bun scripts/migrate-hash-discord-ids.ts --hash-only --yes
 *      (catches rows written between step 2 and the deploy)
 *   5. bun scripts/migrate-hash-discord-ids.ts --encrypt --yes
 *      (encrypts the id columns in place; only rows that already
 *      have a hash — lookups keep working throughout)
 *   6. bun scripts/migrate-hash-discord-ids.ts --verify
 *      (every row: hash matches the decrypted id, id is a valid
 *      snowflake, no duplicate hashes, no plaintext left)
 *
 * Modes:
 *   --dry-run            Report what --hash-only and --encrypt would do.
 *                        Default when no mode flag is given. Never writes.
 *   --hash-only          Fill *_hash columns from the id columns.
 *   --encrypt            Encrypt id columns in place (hash must exist).
 *   --verify             Read-only check of the whole migration.
 *   --decrypt-plaintext  Rollback for --encrypt only: restores plaintext
 *                        ids from ciphertext. Hashes are left in place
 *                        (old code ignores them).
 *   --yes                Required for any write against a non-localhost
 *                        database. --dry-run and --verify never need it.
 *
 * The script refuses to write to a non-localhost database without
 * --yes, and prints the target host before doing anything.
 *
 * Run: bun scripts/migrate-hash-discord-ids.ts [--dry-run|--hash-only|--encrypt|--verify|--decrypt-plaintext] [--yes]
 */
import { Pool } from "pg";
import { decryptField, discordDbHash, encryptField } from "../lib/crypto";
import { databaseUrl, dbTlsConfig, ensureSchema } from "../lib/db";

const BATCH = 500;
const SNOWFLAKE = /^\d{5,25}$/;

type Scope = "guild" | "user" | "role";

/** Uniqueness key of one table, as hash columns (plus any plain
 *  grouping column). The hash of a single id is NOT unique in
 *  v2_discord_grants (same user in many guilds), reservations
 *  (same user, many months) or link codes (many codes per user) —
 *  only the full key is. Used by --verify's duplicate check. */
interface DupKey {
  table: string;
  /** SQL expression list for GROUP BY, e.g. ["guild_id_hash", "discord_user_id_hash"]. */
  columns: string[];
  /** Extra WHERE fragment for the table (same shape as IdColumn.where). */
  where?: string;
  whereParams?: unknown[];
}

const DUP_KEYS: DupKey[] = [
  { table: "v2_discord_guilds", columns: ["guild_id_hash"] },
  { table: "v2_discord_links", columns: ["discord_user_id_hash"] },
  { table: "v2_identity_discord_links", columns: ["discord_user_id_hash"] },
  { table: "v2_social_discord_links", columns: ["discord_user_id_hash"] },
  { table: "v2_discord_grants", columns: ["guild_id_hash", "discord_user_id_hash"] },
  { table: "v2_free_grant_reservations", columns: ["guild_id_hash", "discord_user_id_hash", "month"] },
  { table: "v2_guild_plans", columns: ["guild_id_hash"] },
  { table: "v2_social_passes", columns: ["provider", "provider_user_id_hash"], where: "provider = $1", whereParams: ["discord"] },
];

interface IdColumn {
  table: string;
  /** Id column (holds plaintext before --encrypt, ciphertext after). */
  plain: string;
  /** Hash column, filled by --hash-only. Null when the id is never
   *  looked up by value (role ids are only ever read back) — those
   *  columns are encrypted in place with no hash column. */
  hash: string | null;
  scope: Scope;
  /** Extra WHERE fragment for the table (e.g. provider filter). */
  where?: string;
  /** Extra params for `where`, appended after the batch params. */
  whereParams?: unknown[];
}

const COLUMNS: IdColumn[] = [
  { table: "v2_discord_guilds", plain: "guild_id", hash: "guild_id_hash", scope: "guild" },
  { table: "v2_discord_guilds", plain: "role_id", hash: null, scope: "role" },
  { table: "v2_discord_guilds", plain: "basic_role_id", hash: null, scope: "role" },
  { table: "v2_discord_links", plain: "discord_user_id", hash: "discord_user_id_hash", scope: "user" },
  { table: "v2_identity_discord_links", plain: "discord_user_id", hash: "discord_user_id_hash", scope: "user" },
  { table: "v2_social_discord_links", plain: "discord_user_id", hash: "discord_user_id_hash", scope: "user" },
  { table: "v2_discord_link_codes", plain: "discord_user_id", hash: "discord_user_id_hash", scope: "user" },
  { table: "v2_discord_link_codes", plain: "guild_id", hash: "guild_id_hash", scope: "guild" },
  { table: "v2_discord_grants", plain: "guild_id", hash: "guild_id_hash", scope: "guild" },
  { table: "v2_discord_grants", plain: "discord_user_id", hash: "discord_user_id_hash", scope: "user" },
  { table: "v2_free_grant_reservations", plain: "guild_id", hash: "guild_id_hash", scope: "guild" },
  { table: "v2_free_grant_reservations", plain: "discord_user_id", hash: "discord_user_id_hash", scope: "user" },
  { table: "v2_guild_plans", plain: "guild_id", hash: "guild_id_hash", scope: "guild" },
  { table: "v2_social_passes", plain: "provider_user_id", hash: "provider_user_id_hash", scope: "user", where: "provider = $1", whereParams: ["discord"] },
  { table: "v2_stripe_orders", plain: "guild_id", hash: "guild_id_hash", scope: "guild" },
];

interface Stats {
  hashed: number;
  encrypted: number;
  decrypted: number;
  skippedDuplicateHash: number;
  skippedNoHash: number;
  alreadyDone: number;
}

function parseArgs(): { mode: "dry-run" | "hash-only" | "encrypt" | "verify" | "decrypt-plaintext"; yes: boolean } {
  const args = process.argv.slice(2);
  let mode: "dry-run" | "hash-only" | "encrypt" | "verify" | "decrypt-plaintext" = "dry-run";
  for (const arg of args) {
    if (arg === "--hash-only") mode = "hash-only";
    else if (arg === "--encrypt") mode = "encrypt";
    else if (arg === "--verify") mode = "verify";
    else if (arg === "--decrypt-plaintext") mode = "decrypt-plaintext";
    else if (arg === "--dry-run") mode = "dry-run";
    else if (arg === "--yes") continue;
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return { mode, yes: args.includes("--yes") };
}

function targetHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "(unparsable url)";
  }
}

function isLocalhost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/** Decrypts an id column value (ciphertext or legacy plaintext). */
function rawId(value: string): string | null {
  try {
    return decryptField(value);
  } catch {
    return null;
  }
}

async function hashOnly(pool: Pool, dryRun: boolean, stats: Stats): Promise<void> {
  for (const col of COLUMNS) {
    if (!col.hash) continue; // never looked up by value: no hash column
    const whereExtra = col.where ? ` AND (${col.where})` : "";
    const whereParams = col.whereParams ?? [];
    // Rows still missing a hash. ctid is the row handle — it avoids
    // per-table primary-key knowledge and stays valid in the batch.
    const { rows } = await pool.query<{ ctid: string; value: string }>(
      `SELECT ctid::text AS ctid, "${col.plain}" AS value FROM ${col.table}
       WHERE "${col.hash}" IS NULL AND "${col.plain}" IS NOT NULL${whereExtra}
       ORDER BY ctid LIMIT $${whereParams.length + 1}`,
      [...whereParams, BATCH],
    );
    for (const row of rows) {
      const raw = rawId(row.value);
      if (raw === null) {
        console.error(`  !! ${col.table}.${col.plain}: undecryptable value, skipped (ctid ${row.ctid})`);
        continue;
      }
      const hash = discordDbHash(col.scope, raw);
      if (dryRun) {
        stats.hashed++;
        continue;
      }
      // A duplicate (same id twice — e.g. a row written by old code
      // in the deploy gap next to the new-code row) violates the
      // hash unique index: Postgres raises 23505, the row is
      // skipped and reported instead of aborting the batch.
      try {
        await pool.query(`UPDATE ${col.table} SET "${col.hash}" = $1 WHERE ctid::text = $2`, [hash, row.ctid]);
        stats.hashed++;
      } catch (error) {
        if ((error as { code?: string }).code === "23505") {
          console.error(
            `  !! ${col.table}.${col.plain}: hash already exists on another row (duplicate id, ctid ${row.ctid}) — skipped, clean up manually`,
          );
          stats.skippedDuplicateHash++;
        } else {
          throw error;
        }
      }
    }
    if (rows.length === 0) {
      console.log(`  ${col.table}.${col.plain}: nothing to hash`);
    } else {
      console.log(`  ${col.table}.${col.plain}: ${rows.length} row(s) ${dryRun ? "would hash" : "hashed"}`);
    }
  }
}

async function encrypt(pool: Pool, dryRun: boolean, stats: Stats): Promise<void> {
  for (const col of COLUMNS) {
    const whereExtra = col.where ? ` AND (${col.where})` : "";
    const whereParams = col.whereParams ?? [];
    // Only rows that already have a hash: the new code looks ids up
    // by hash, so a row must never be encrypted before it is hashed.
    // (Columns without a hash — role ids — have no lookup to break.)
    const hashGuard = col.hash ? ` AND "${col.hash}" IS NOT NULL` : "";
    const { rows } = await pool.query<{ ctid: string; value: string }>(
      `SELECT ctid::text AS ctid, "${col.plain}" AS value FROM ${col.table}
       WHERE "${col.plain}" IS NOT NULL AND "${col.plain}" NOT LIKE 'enc:v1:%'
         ${hashGuard}${whereExtra}
       ORDER BY ctid LIMIT $${whereParams.length + 1}`,
      [...whereParams, BATCH],
    );
    const skipped = col.hash
      ? await pool.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM ${col.table}
           WHERE "${col.plain}" IS NOT NULL AND "${col.plain}" NOT LIKE 'enc:v1:%'
             AND "${col.hash}" IS NULL${whereExtra}`,
          whereParams,
        )
      : { rows: [{ n: "0" }] };
    const skippedCount = Number(skipped.rows[0]?.n ?? 0);
    if (skippedCount > 0) {
      console.log(`  ${col.table}.${col.plain}: ${skippedCount} plaintext row(s) WITHOUT a hash — skipped, run --hash-only first`);
      stats.skippedNoHash += skippedCount;
    }
    for (const row of rows) {
      const raw = rawId(row.value);
      if (raw === null) {
        console.error(`  !! ${col.table}.${col.plain}: undecryptable value, skipped (ctid ${row.ctid})`);
        continue;
      }
      if (dryRun) {
        stats.encrypted++;
        continue;
      }
      await pool.query(`UPDATE ${col.table} SET "${col.plain}" = $1 WHERE ctid::text = $2`, [
        encryptField(raw),
        row.ctid,
      ]);
      stats.encrypted++;
    }
    if (rows.length === 0 && skippedCount === 0) {
      console.log(`  ${col.table}.${col.plain}: nothing to encrypt`);
    } else if (rows.length > 0) {
      console.log(`  ${col.table}.${col.plain}: ${rows.length} row(s) ${dryRun ? "would encrypt" : "encrypted"}`);
    }
  }
}

async function decryptPlaintext(pool: Pool, dryRun: boolean, stats: Stats): Promise<void> {
  for (const col of COLUMNS) {
    const whereExtra = col.where ? ` AND (${col.where})` : "";
    const whereParams = col.whereParams ?? [];
    const { rows } = await pool.query<{ ctid: string; value: string }>(
      `SELECT ctid::text AS ctid, "${col.plain}" AS value FROM ${col.table}
       WHERE "${col.plain}" LIKE 'enc:v1:%'${whereExtra}
       ORDER BY ctid LIMIT $${whereParams.length + 1}`,
      [...whereParams, BATCH],
    );
    for (const row of rows) {
      const raw = rawId(row.value);
      if (raw === null) {
        console.error(`  !! ${col.table}.${col.plain}: undecryptable value, skipped (ctid ${row.ctid})`);
        continue;
      }
      if (dryRun) {
        stats.decrypted++;
        continue;
      }
      await pool.query(`UPDATE ${col.table} SET "${col.plain}" = $1 WHERE ctid::text = $2`, [raw, row.ctid]);
      stats.decrypted++;
    }
    console.log(`  ${col.table}.${col.plain}: ${rows.length} row(s) ${dryRun ? "would restore to plaintext" : "restored to plaintext"}`);
  }
}

async function verify(pool: Pool): Promise<boolean> {
  let ok = true;
  for (const col of COLUMNS) {
    const whereExtra = col.where ? ` WHERE (${col.where})` : "";
    const whereParams = col.whereParams ?? [];
    const hashSelect = col.hash
      ? `count(*) FILTER (WHERE "${col.hash}" IS NULL AND "${col.plain}" IS NOT NULL)::text AS no_hash,`
      : `'0' AS no_hash,`;
    const counts = await pool.query<{ total: string; no_hash: string; plaintext: string }>(
      `SELECT count(*)::text AS total,
              ${hashSelect}
              count(*) FILTER (WHERE "${col.plain}" IS NOT NULL AND "${col.plain}" NOT LIKE 'enc:v1:%')::text AS plaintext
       FROM ${col.table}${whereExtra}`,
      whereParams,
    );
    const { total, no_hash, plaintext } = counts.rows[0] ?? { total: "0", no_hash: "0", plaintext: "0" };
    // Duplicate check on the table's full uniqueness key (a single
    // user hash repeats legitimately across guilds in grants).
    const dupKey = DUP_KEYS.find((key) => key.table === col.table);
    const dups =
      dupKey && col.hash
        ? await pool.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM (
               SELECT 1 FROM ${col.table}
               WHERE ${dupKey.columns.map((c) => `"${c}" IS NOT NULL`).join(" AND ")}${dupKey.where ? ` AND (${dupKey.where})` : ""}
               GROUP BY ${dupKey.columns.map((c) => `"${c}"`).join(", ")} HAVING count(*) > 1
             ) dupes`,
            dupKey.whereParams ?? [],
          )
        : { rows: [{ n: "0" }] };
    // Every row: the stored hash must equal the hash of the decrypted
    // id, and the id must be a valid snowflake. Batched by ctid.
    let badHash = 0;
    let badFormat = 0;
    let lastCtid = "";
    for (;;) {
      const hashCol = col.hash ? `"${col.hash}" AS hash` : `NULL AS hash`;
      const { rows } = await pool.query<{ ctid: string; value: string; hash: string | null }>(
        `SELECT ctid::text AS ctid, "${col.plain}" AS value, ${hashCol} FROM ${col.table}
         WHERE "${col.plain}" IS NOT NULL${whereExtra ? ` AND (${col.where})` : ""} AND ctid::text > $${whereParams.length + 1}
         ORDER BY ctid LIMIT $${whereParams.length + 2}`,
        [...whereParams, lastCtid, BATCH],
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        const raw = rawId(row.value);
        if (raw === null) badHash++;
        else if (col.hash && row.hash !== discordDbHash(col.scope, raw)) badHash++;
        else if (!SNOWFLAKE.test(raw)) badFormat++;
        lastCtid = row.ctid;
      }
      if (rows.length < BATCH) break;
    }
    const dupCount = Number(dups.rows[0]?.n ?? 0);
    const line = `${col.table}.${col.plain}: ${total} rows, ${no_hash} without hash, ${plaintext} plaintext, ${dupCount} duplicate key(s), ${badHash} bad hash(es), ${badFormat} bad format(s)`;
    if (Number(no_hash) > 0 || Number(plaintext) > 0 || dupCount > 0 || badHash > 0 || badFormat > 0) {
      console.error(`  FAIL ${line}`);
      ok = false;
    } else {
      console.log(`  ok ${line}`);
    }
  }
  return ok;
}

async function main(): Promise<void> {
  const { mode, yes } = parseArgs();
  const url = databaseUrl();
  if (!url) {
    console.error("No DATABASE_URL (or POSTGRES_* URL) configured.");
    process.exit(2);
  }
  const host = targetHost(url);
  const writes = mode === "hash-only" || mode === "encrypt" || mode === "decrypt-plaintext";
  if (writes && !isLocalhost(host) && !yes) {
    console.error(
      `Refusing to write to non-localhost database ${host} without --yes.\n` +
        "Re-run with --yes once you have confirmed the target, or use --dry-run / --verify (read-only).",
    );
    process.exit(2);
  }
  console.log(`Target: ${host} (mode: ${mode}${writes ? ", writes enabled" : ", read-only"})`);
  const tls = dbTlsConfig(url);
  let connectionString = url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete("sslmode");
    connectionString = parsed.toString();
  } catch { /* keep original */ }
  const pool = new Pool({ connectionString, max: 2, ssl: tls });
  try {
    // Additive DDL: hash columns + unique indexes (IF NOT EXISTS).
    await ensureSchema(pool);
    const stats: Stats = {
      hashed: 0,
      encrypted: 0,
      decrypted: 0,
      skippedDuplicateHash: 0,
      skippedNoHash: 0,
      alreadyDone: 0,
    };
    if (mode === "dry-run") {
      console.log("Dry run — hash step:");
      await hashOnly(pool, true, stats);
      console.log("Dry run — encrypt step:");
      await encrypt(pool, true, stats);
      console.log(`\nWould hash ${stats.hashed} value(s), encrypt ${stats.encrypted} value(s), skip ${stats.skippedNoHash} plaintext value(s) without a hash.`);
    } else if (mode === "hash-only") {
      await hashOnly(pool, false, stats);
      console.log(`\nHashed ${stats.hashed} value(s), skipped ${stats.skippedDuplicateHash} duplicate(s).`);
    } else if (mode === "encrypt") {
      await encrypt(pool, false, stats);
      console.log(`\nEncrypted ${stats.encrypted} value(s), skipped ${stats.skippedNoHash} plaintext value(s) without a hash.`);
    } else if (mode === "decrypt-plaintext") {
      await decryptPlaintext(pool, false, stats);
      console.log(`\nRestored ${stats.decrypted} value(s) to plaintext.`);
    } else {
      console.log("Verifying every row (hash == SHA-256 of the decrypted id, valid snowflake, no duplicates, no plaintext):");
      const ok = await verify(pool);
      console.log(ok ? "\nVerify PASSED: no plaintext ids remain and every lookup hash is correct." : "\nVerify FAILED: see FAIL lines above.");
      if (!ok) process.exit(1);
    }
    if (stats.skippedDuplicateHash > 0) {
      console.error("\nDuplicate hash(es) found — resolve the duplicate rows manually before continuing (see runbook).");
      process.exit(1);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", (error as Error)?.message ?? error);
  process.exit(1);
});
