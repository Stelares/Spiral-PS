/**
 * End-to-end test for the Discord/social id hashing migration
 * (audit 2026-12-26 §2.2, §2.6 item 6).
 *
 * Proves, against a real throwaway local Postgres (never production):
 *  - legacy plaintext rows still resolve after --hash-only,
 *  - every lookup still works after --encrypt (hash + ciphertext),
 *  - raw ids round-trip (decrypted values equal the originals),
 *  - uniqueness still holds (duplicate links still clash with 23505),
 *  - no plaintext id remains in any migrated column (--verify),
 *  - a row written by old code in the deploy gap is adopted, not duplicated,
 *  - --decrypt-plaintext reverses --encrypt.
 *
 * Run:
 *   DATABASE_URL=postgres://postgres:<password>@localhost:5432/spiral_hash_test \
 *   SESSION_SECRET=test-hash-migration-secret \
 *   bun scripts/test-hash-migration.ts
 *
 * The script refuses to run unless DATABASE_URL points at localhost,
 * and it drops + recreates its own tables at start, so re-runs are safe.
 */
import { spawnSync } from "node:child_process";
import { createIdentity, hashSubject, linkAccount } from "../lib/auth-identity";
import { encryptField } from "../lib/crypto";
import { getDb } from "../lib/db";
import { recordVerification } from "../lib/verification";

const url = process.env.DATABASE_URL ?? "";
let host = "";
try {
  host = new URL(url).hostname;
} catch {
  /* handled below */
}
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error("Refusing to run: DATABASE_URL must point at localhost (throwaway test DB).");
  process.exit(2);
}
if (!process.env.SESSION_SECRET && !process.env.SPIRALID_ENCRYPTION_KEY) {
  console.error("Set SESSION_SECRET (any test value) so encryptField uses a known key.");
  process.exit(2);
}

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}${detail ? ` (${detail})` : ""}`);
  }
}

// Role calls are answered here; this script never reaches Discord.
process.env.DISCORD_BOT_TOKEN = "test-bot-token";
const removedRoles: string[] = [];
globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  if (init?.method === "DELETE") removedRoles.push(new URL(String(input)).pathname.replace(/^\/api\/v\d+/, ""));
  return new Response(null, { status: 204 });
}) as typeof fetch;

function runMigration(args: string[]): { status: number | null; output: string } {
  const result = spawnSync("bun", ["scripts/migrate-hash-discord-ids.ts", ...args], {
    cwd: process.cwd(),
    env: process.env,
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

const GUILD1 = "111111111111111111";
const GUILD2 = "222222222222222222";
const ROLE1 = "333333333333333333";
const ROLE2 = "444444444444444444";
const ROLE_BASIC = "555555555555555555";
const USER_A = "666666666666666666";
const USER_B = "777777777777777777";
const USER_C = "888888888888888888";
const USER_SOCIAL = "999999999999999999";
const PASS1 = "spiral_test_pass_1";
const PASS2 = "spiral_test_pass_2";
const PASS3 = "spiral_test_pass_3";
const ADDRESS = "0x742d35cc6634c0532925a3b844bc454e4438f44e";

const db = getDb();
if (!db) {
  console.error("No database — set DATABASE_URL.");
  process.exit(2);
}
const { ensureSchema } = await import("../lib/db");
await ensureSchema(db);

// --- Fresh start: drop every table this test touches. -------------------
// ensureSchema/ensureIdentitySchema/ensureVerificationSchema memoize
// on globalThis, so the caches must be cleared after the drop or the
// re-ensure below would be a no-op and the seeds would fail.
const g = globalThis as unknown as {
  spiralSchemaReady?: Promise<void>;
  spiralIdentitySchemaReady?: Promise<unknown>;
  spiralVerificationSchemaReady?: Promise<void>;
};
const TABLES = [
  "v2_discord_guilds",
  "v2_discord_links",
  "v2_identity_discord_links",
  "v2_social_discord_links",
  "v2_discord_link_codes",
  "v2_discord_grants",
  "v2_free_grant_reservations",
  "v2_guild_plans",
  "v2_social_passes",
  "v2_stripe_orders",
  "v2_users",
  "v2_passes",
  "v2_identities",
  "v2_linked_accounts",
  "v2_verifications",
];
for (const table of TABLES) {
  await db.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
}
g.spiralSchemaReady = undefined;
g.spiralIdentitySchemaReady = undefined;
g.spiralVerificationSchemaReady = undefined;
await ensureSchema(db);
// basic_role_id is added lazily by ensureBasicRoleColumn (lib/discord.ts),
// not by ensureSchema — add it here so the legacy seed can use it.
await db.query("ALTER TABLE v2_discord_guilds ADD COLUMN IF NOT EXISTS basic_role_id TEXT");
const { ensureIdentitySchema } = await import("../lib/auth-identity");
await ensureIdentitySchema();
const { ensureVerificationSchema } = await import("../lib/verification");
await ensureVerificationSchema();

const month = new Date().toISOString().slice(0, 7) + "-01";

// --- Seed LEGACY rows: plaintext ids, NULL hashes (old-code shape). -----
await db.query(
  `INSERT INTO v2_discord_guilds (guild_id, role_id, min_score, allow_social, basic_role_id)
   VALUES ($1, $2, 50, true, $3), ($4, $5, 50, false, NULL)`,
  [GUILD1, ROLE1, ROLE_BASIC, GUILD2, ROLE2],
);
await db.query(
  "INSERT INTO v2_users (address, score, is_verified, created_at) VALUES ($1, 0.8, true, '2025-01-01'), ($2, 0.1, false, now()), ($3, 0.1, false, now())",
  [ADDRESS.toLowerCase(), "0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"],
);
await db.query(
  "INSERT INTO v2_passes (id, address, handle) VALUES ($1, $2, 'testuser'), ($3, $4, 'testuser2'), ($5, $6, 'testuser3')",
  [
    PASS1,
    ADDRESS.toLowerCase(),
    PASS2,
    "0x1111111111111111111111111111111111111111",
    PASS3,
    "0x2222222222222222222222222222222222222222",
  ],
);
await db.query(
  "INSERT INTO v2_discord_links (discord_user_id, pass_id) VALUES ($1, $2), ($3, $4)",
  [USER_A, PASS1, USER_B, PASS2],
);
const identity = await createIdentity();
await linkAccount(identity.id, "wallet", hashSubject(ADDRESS), "0x742d…f44e", { secret: ADDRESS.toLowerCase() });
await recordVerification(identity.id, { method: "wallet", provider: "evm", evidence: { ageDays: 100 } });
await recordVerification(identity.id, {
  method: "antibot",
  provider: "turnstile",
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
});
await db.query("INSERT INTO v2_identity_discord_links (discord_user_id, identity_id) VALUES ($1, $2)", [
  USER_C,
  identity.id,
]);
// Sealed social pass for USER_A (same Discord user as the wallet pass:
// this is what readCommunityVerified joins on), plus a social-only user.
const socialA = await db.query<{ id: string }>(
  "INSERT INTO v2_social_passes (id, provider, provider_user_id, score, is_sealed) VALUES ($1, 'discord', $2, 0.28, true) RETURNING id",
  ["spiral_social_test_a", USER_A],
);
const socialPassAId = socialA.rows[0].id;
await db.query("INSERT INTO v2_social_discord_links (discord_user_id, social_pass_id) VALUES ($1, $2)", [
  USER_A,
  socialPassAId,
]);
const socialUser = await db.query<{ id: string }>(
  "INSERT INTO v2_social_passes (id, provider, provider_user_id, score, is_sealed) VALUES ($1, 'discord', $2, 0.28, true) RETURNING id",
  ["spiral_social_test_user", USER_SOCIAL],
);
const socialPassUserId = socialUser.rows[0].id;
await db.query("INSERT INTO v2_social_discord_links (discord_user_id, social_pass_id) VALUES ($1, $2)", [
  USER_SOCIAL,
  socialPassUserId,
]);
const { hashLinkCode } = await import("../lib/discord");
await db.query(
  `INSERT INTO v2_discord_link_codes (code_hash, discord_user_id, guild_id, expires_at)
   VALUES ($1, $2, $3, now() + interval '15 minutes')`,
  [hashLinkCode("TESTCODE1234"), USER_B, GUILD1],
);
await db.query(
  `INSERT INTO v2_discord_grants (guild_id, discord_user_id, pass_id)
   VALUES ($1, $2, $3), ($1, $4, $5), ($6, $2, $3)`,
  [GUILD1, USER_A, PASS1, USER_B, PASS2, GUILD2],
);
await db.query(
  "INSERT INTO v2_free_grant_reservations (guild_id, discord_user_id, month) VALUES ($1, $2, $3)",
  [GUILD2, USER_A, month],
);
await db.query("INSERT INTO v2_guild_plans (guild_id, plan) VALUES ($1, 'community')", [GUILD1]);
await db.query(
  `INSERT INTO v2_stripe_orders (session_id, plan, customer_email, subscription_id, guild_id)
   VALUES ('cs_test_claim_1', 'community', $1, NULL, NULL),
          ('cs_test_claim_2', 'community', $1, NULL, $2)`,
  [encryptField("buyer@example.com"), GUILD1],
);

// --- Step 1: --hash-only (old code still running). -----------------------
console.log("\n--- migration --hash-only ---");
{
  const run = runMigration(["--hash-only", "--yes"]);
  check("migration --hash-only exits 0", run.status === 0, run.output.slice(-500));
}

const discord = await import("../lib/discord");
const social = await import("../lib/social");
const plans = await import("../lib/plans");
const stripe = await import("../lib/stripe");
const verification = await import("../lib/verification");

async function checkReads(phase: string): Promise<void> {
  console.log(`\n--- lib reads (${phase}) ---`);
  const config = await discord.getGuildConfig(GUILD1);
  check(`${phase}: guild config role id round-trips`, config?.roleId === ROLE1, String(config?.roleId));
  check(`${phase}: guild config basic role id round-trips`, config?.basicRoleId === ROLE_BASIC);
  check(`${phase}: guild config allowSocial`, config?.allowSocial === true);
  check(`${phase}: unknown guild has no config`, (await discord.getGuildConfig("123123123123123123")) === null);
  const linkA = await discord.getLinkByDiscordUser(USER_A);
  check(`${phase}: link by discord user`, linkA?.passId === PASS1, JSON.stringify(linkA));
  check(`${phase}: link by pass`, (await discord.getLinkByPass(PASS1))?.discordUserId === USER_A);
  check(`${phase}: no link for unknown user`, (await discord.getLinkByDiscordUser("123123123123123123")) === null);
  const idLink = await discord.getIdentityLinkByDiscordUser(USER_C);
  check(`${phase}: identity link by discord user`, idLink?.identityId === identity.id);
  check(
    `${phase}: identity link by identity`,
    (await discord.getIdentityLinkByIdentity(identity.id))?.discordUserId === USER_C,
  );
  const sLink = await discord.getSocialLinkByDiscordUser(USER_SOCIAL);
  check(`${phase}: social link by discord user`, sLink?.socialPassId === socialPassUserId);
  check(
    `${phase}: social link by pass`,
    (await discord.getSocialLinkByPass(socialPassUserId))?.discordUserId === USER_SOCIAL,
  );
  const sPass = await social.getSocialPassByDiscordUser(USER_SOCIAL);
  check(`${phase}: social pass provider id round-trips`, sPass?.providerUserId === USER_SOCIAL, sPass?.providerUserId);
  check(`${phase}: social pass still sealed`, sPass?.sealed === true);
  const peeked = await discord.peekLinkCode("TESTCODE1234");
  check(
    `${phase}: link code peek returns raw ids`,
    peeked.ok && peeked.discordUserId === USER_B && peeked.guildId === GUILD1,
    JSON.stringify(peeked),
  );
  check(`${phase}: guild stats`, (await discord.guildStats(GUILD1)).granted === 2);
  check(`${phase}: monthly verified count`, (await plans.monthlyVerifiedCount(GUILD1)) === 2);
  check(`${phase}: already granted this month`, (await plans.alreadyGrantedThisMonth(GUILD1, USER_A)) === true);
  check(`${phase}: guild plan`, (await plans.getGuildPlan(GUILD1)).plan === "community");
  const listed = await plans.listGuildPlans();
  check(
    `${phase}: plan listing returns raw guild id`,
    listed?.some((row) => row.guildId === GUILD1 && row.plan === "community") ?? false,
    JSON.stringify(listed),
  );
  const state = await verification.getVerificationStateForWalletAddress(ADDRESS);
  check(`${phase}: communityVerified via hash join`, state.communityVerified === true);
  check(
    `${phase}: free-cap reservation still counts`,
    (await plans.reserveFreeGrantSlot(GUILD2, USER_A)) === true,
  );
}

await checkReads("hashed, plaintext ids");

// --- Step 2: uniqueness still holds. ------------------------------------
console.log("\n--- uniqueness ---");
{
  let threw23505 = false;
  try {
    await discord.createLink(USER_A, PASS2);
  } catch (error) {
    threw23505 = (error as { code?: string }).code === "23505";
  }
  check("duplicate wallet link still clashes (23505)", threw23505);
  let threwSocial = false;
  try {
    await discord.createSocialLink(USER_SOCIAL, socialPassAId);
  } catch (error) {
    threwSocial = (error as { code?: string }).code === "23505";
  }
  check("duplicate social link still clashes (23505)", threwSocial);
}

// --- Step 3: claim flow on hashed orders. --------------------------------
console.log("\n--- stripe claim ---");
{
  check("unbound order claims", (await stripe.tryClaimOrder(db, "cs_test_claim_1", GUILD1)) === "claimed");
  check("re-claim same guild is idempotent", (await stripe.tryClaimOrder(db, "cs_test_claim_1", GUILD1)) === "claimed");
  check("claim to another guild is refused", (await stripe.tryClaimOrder(db, "cs_test_claim_1", GUILD2)) === "already-claimed");
  // Legacy plaintext-bound order: the claim heals it (hash + ciphertext).
  check("legacy bound order claims to its guild", (await stripe.tryClaimOrder(db, "cs_test_claim_2", GUILD1)) === "claimed");
  const healed = await db.query<{ guild_id: string; guild_id_hash: string }>(
    "SELECT guild_id, guild_id_hash FROM v2_stripe_orders WHERE session_id = 'cs_test_claim_2'",
  );
  check(
    "legacy order healed to ciphertext + hash",
    healed.rows[0].guild_id.startsWith("enc:v1:") && healed.rows[0].guild_id_hash !== null,
    JSON.stringify(healed.rows[0]).slice(0, 120),
  );
  check("healed order refuses another guild", (await stripe.tryClaimOrder(db, "cs_test_claim_2", GUILD2)) === "already-claimed");
  check("unknown order is not-found", (await stripe.tryClaimOrder(db, "cs_test_nope", GUILD1)) === "not-found");
}

// --- Step 4: link-code round trip + grant bookkeeping on hashed rows. ----
console.log("\n--- link codes + grants ---");
{
  const code = await discord.createLinkCode(USER_C, GUILD2);
  const peeked = await discord.peekLinkCode(code);
  check("fresh code peeks raw ids", peeked.ok && peeked.discordUserId === USER_C && peeked.guildId === GUILD2);
  const consumed = await discord.consumeLinkCode(code);
  check("fresh code consumes raw ids", consumed.ok && consumed.discordUserId === USER_C && consumed.guildId === GUILD2);
  check("consumed code is used", (await discord.consumeLinkCode(code)).ok === false);
  await discord.recordGrant(GUILD2, USER_B, PASS2);
  check("grant recorded", (await discord.guildStats(GUILD2)).granted === 2);
  await discord.revokeSeal(GUILD2, USER_B);
  check("grant removed", (await discord.guildStats(GUILD2)).granted === 1);
}

// --- Step 5: --encrypt + --verify. ---------------------------------------
console.log("\n--- migration --encrypt ---");
{
  const run = runMigration(["--encrypt", "--yes"]);
  check("migration --encrypt exits 0", run.status === 0, run.output.slice(-500));
}
console.log("\n--- migration --verify ---");
{
  const run = runMigration(["--verify"]);
  check("migration --verify exits 0", run.status === 0, run.output.slice(-2000));
}

await checkReads("encrypted ids");

// --- Step 6: no plaintext id remains anywhere. ---------------------------
console.log("\n--- plaintext scan ---");
{
  const columns: [string, string][] = [
    ["v2_discord_guilds", "guild_id"],
    ["v2_discord_guilds", "role_id"],
    ["v2_discord_guilds", "basic_role_id"],
    ["v2_discord_links", "discord_user_id"],
    ["v2_identity_discord_links", "discord_user_id"],
    ["v2_social_discord_links", "discord_user_id"],
    ["v2_discord_link_codes", "discord_user_id"],
    ["v2_discord_link_codes", "guild_id"],
    ["v2_discord_grants", "guild_id"],
    ["v2_discord_grants", "discord_user_id"],
    ["v2_free_grant_reservations", "guild_id"],
    ["v2_free_grant_reservations", "discord_user_id"],
    ["v2_guild_plans", "guild_id"],
    ["v2_social_passes", "provider_user_id"],
    ["v2_stripe_orders", "guild_id"],
  ];
  for (const [table, column] of columns) {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${table} WHERE "${column}" ~ '^\\d{5,25}$'`,
    );
    check(`no plaintext snowflake in ${table}.${column}`, rows[0].n === "0", `${rows[0].n} row(s)`);
  }
}

// --- Step 7: deploy-gap row (old code writes plaintext after --encrypt). --
console.log("\n--- deploy-gap adoption ---");
{
  await db.query("INSERT INTO v2_discord_links (discord_user_id, pass_id) VALUES ($1, $2)", [USER_C, PASS3]);
  const gap = await discord.getLinkByDiscordUser(USER_C);
  check("gap row resolves via legacy fallback", gap?.passId === PASS3, JSON.stringify(gap));
  await discord.createLink(USER_C, PASS3);
  const after = await db.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM v2_discord_links WHERE pass_id = $1",
    [PASS3],
  );
  check("gap row adopted, not duplicated", after.rows[0].n === "1", `${after.rows[0].n} row(s)`);
  const runHash = runMigration(["--hash-only", "--yes"]);
  check("gap row hashes", runHash.status === 0, runHash.output.slice(-300));
  const runEnc = runMigration(["--encrypt", "--yes"]);
  check("gap row encrypts", runEnc.status === 0, runEnc.output.slice(-300));
  const runVerify = runMigration(["--verify"]);
  check("verify passes after gap adoption", runVerify.status === 0, runVerify.output.slice(-500));
}

// --- Step 8: unlink still strips roles (raw ids from the DB). ------------
console.log("\n--- unlink ---");
{
  removedRoles.length = 0;
  await discord.unlinkDiscordUser(USER_B);
  check(
    "unlink removes both roles by raw guild + role id",
    [ROLE1, ROLE_BASIC].every((role) => removedRoles.includes(`/guilds/${GUILD1}/members/${USER_B}/roles/${role}`)),
    JSON.stringify(removedRoles),
  );
  check("unlink removes the link", (await discord.getLinkByDiscordUser(USER_B)) === null);
}

// --- Step 9: --decrypt-plaintext reverses --encrypt, then redo. ----------
console.log("\n--- rollback + redo ---");
{
  const runDecrypt = runMigration(["--decrypt-plaintext", "--yes"]);
  check("decrypt-plaintext exits 0", runDecrypt.status === 0, runDecrypt.output.slice(-300));
  const { rows } = await db.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM v2_discord_links WHERE discord_user_id ~ '^\\d{5,25}$'",
  );
  check("plaintext is back after rollback", Number(rows[0].n) > 0, `${rows[0].n} row(s)`);
  check("reads still work on rolled-back rows", (await discord.getLinkByDiscordUser(USER_A))?.passId === PASS1);
  const runHash = runMigration(["--hash-only", "--yes"]);
  const runEnc = runMigration(["--encrypt", "--yes"]);
  const runVerify = runMigration(["--verify"]);
  check("redo: hash + encrypt + verify pass", runHash.status === 0 && runEnc.status === 0 && runVerify.status === 0);
}

// --- Cleanup: drop the test tables. ---------------------------------------
for (const table of TABLES) {
  await db.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
}
await db.query("DROP TABLE IF EXISTS v2_discord_guilds CASCADE").catch(() => null);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
