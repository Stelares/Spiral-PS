import type { Pool } from "pg";
import { findIdentityByLinkedAccount, hashSubject } from "./auth-identity";
import { decryptId } from "./crypto";
import { revokeSeal } from "./discord";
import { isSocialStale } from "./social";
import {
  listVerifications,
  verificationStateFromRows,
  type VerificationState,
  type WalletUserRow,
} from "./verification";

/**
 * Finds Discord roles whose verification has expired and, only when
 * switched on, removes them.
 *
 * SPIRALID_DISCORD_ROLE_EXPIRY:
 * - "off" (default, and any unknown value): nothing runs.
 * - "report": counts only. Nothing is written and Discord is not called.
 * - "enforce": the first run that sees an expired grant starts a clock
 *   on it; the role goes once it has stayed expired for GRACE_DAYS. So
 *   switching this on removes nothing during the first days.
 *
 * Every read here throws on failure and the grant is then counted as
 * unknown and left alone. The readers in lib/verification.ts answer "not
 * verified" when the database fails, which must never cost a role.
 */
export type RoleExpiryMode = "off" | "report" | "enforce";

export function roleExpiryMode(env: NodeJS.ProcessEnv = process.env): RoleExpiryMode {
  const value = env.SPIRALID_DISCORD_ROLE_EXPIRY?.trim().toLowerCase();
  return value === "report" || value === "enforce" ? value : "off";
}

export const GRACE_DAYS = 7;
/** Bounds what one run can do; the rest waits for the next run. */
export const MAX_REMOVALS_PER_RUN = 25;
const MAX_GRANTS_PER_RUN = 2000;
const TIME_BUDGET_MS = 40_000;
const BATCH = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

export type GrantVerdict = "valid" | "unknown" | ExpiryReason;
export type ExpiryReason = "human-check" | "wallet" | "score" | "wallet-age" | "revoked" | "social-seal" | "social-recheck";

export interface RoleExpiryReport {
  mode: "report" | "enforce";
  totalGrants: number;
  checked: number;
  valid: number;
  /** A read failed or a row is missing; never acted on. */
  unknown: number;
  expired: number;
  expiredByReason: Partial<Record<ExpiryReason, number>>;
  serversWithExpired: number;
  /** Enforce only: expired grants still inside the grace period. */
  inGrace: number;
  removed: number;
  removalFailed: number;
}

function verdictFor(state: VerificationState): GrantVerdict {
  if (state.verifiedHuman) return "valid";
  const missing = state.missing[0] as ExpiryReason | undefined;
  // The age lookup can fail, so an age that was never read proves nothing.
  if (missing === "wallet-age" && !state.walletAgeKnown) return "unknown";
  return missing ?? "revoked";
}

/** Whether the verification behind a grant still holds. Throws when it
 *  cannot be read. The pass id says which kind of grant it is. */
export async function judgeGrant(db: Pool, passId: string, nowMs: number): Promise<GrantVerdict> {
  if (passId.startsWith("identity:")) {
    const rows = await listVerifications(passId.slice("identity:".length));
    // No row at all is missing data, not an expiry.
    if (!rows.some((row) => row.method === "antibot")) return "unknown";
    const state = await verificationStateFromRows(
      { rows, walletAddress: null, user: null, communityVerified: false, identityId: passId.slice("identity:".length) },
      nowMs,
    );
    return state.basicVerified ? "valid" : "human-check";
  }

  const social = await db.query<{ is_sealed: boolean; updated_at: Date }>(
    "SELECT is_sealed, updated_at FROM v2_social_passes WHERE id = $1",
    [passId],
  );
  if (social.rows[0]) {
    if (!social.rows[0].is_sealed) return "social-seal";
    return isSocialStale(social.rows[0].updated_at, new Date(nowMs)) ? "social-recheck" : "valid";
  }

  const { rows: wallets } = await db.query<WalletUserRow & { address: string }>(
    `SELECT u.address, u.score, u.is_verified, u.created_at, u.updated_at
     FROM v2_passes p JOIN v2_users u ON u.address = p.address WHERE p.id = $1`,
    [passId],
  );
  const user = wallets[0];
  if (!user) return "unknown";
  const identity = await findIdentityByLinkedAccount("wallet", hashSubject(user.address));
  const rows = identity ? await listVerifications(identity.id) : [];
  const state = await verificationStateFromRows(
    {
      rows,
      walletAddress: identity ? user.address : null,
      user,
      communityVerified: false,
      identityId: identity?.id ?? null,
    },
    nowMs,
  );
  return verdictFor(state);
}

interface GrantRow {
  guild_id: string;
  discord_user_id: string;
  pass_id: string;
  granted_at: Date;
  expiry_seen_at: Date | null;
}

export async function runRoleExpiry(
  db: Pool,
  mode: "report" | "enforce",
  now: () => number = Date.now,
): Promise<RoleExpiryReport> {
  const startedAt = Date.now();
  const total = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM v2_discord_grants");
  // Random order: when a run cannot cover every grant, the next one
  // does not start with the same ones.
  const { rows: grants } = await db.query<GrantRow>(
    `SELECT guild_id, discord_user_id, pass_id, granted_at, expiry_seen_at
     FROM v2_discord_grants ORDER BY random() LIMIT $1`,
    [MAX_GRANTS_PER_RUN],
  );
  const report: RoleExpiryReport = {
    mode,
    totalGrants: total.rows[0]?.n ?? 0,
    checked: 0,
    valid: 0,
    unknown: 0,
    expired: 0,
    expiredByReason: {},
    serversWithExpired: 0,
    inGrace: 0,
    removed: 0,
    removalFailed: 0,
  };
  const servers = new Set<string>();
  const setSeen = (grant: GrantRow, seenAt: Date | null) =>
    db.query("UPDATE v2_discord_grants SET expiry_seen_at = $3 WHERE guild_id = $1 AND discord_user_id = $2", [
      grant.guild_id,
      grant.discord_user_id,
      seenAt,
    ]);

  for (let i = 0; i < grants.length && Date.now() - startedAt < TIME_BUDGET_MS; i += BATCH) {
    const batch = grants.slice(i, i + BATCH);
    const verdicts = await Promise.all(
      batch.map((grant) => judgeGrant(db, grant.pass_id, now()).catch((): GrantVerdict => "unknown")),
    );
    for (const [index, grant] of batch.entries()) {
      const verdict = verdicts[index];
      const guildId = decryptId(grant.guild_id);
      const userId = decryptId(grant.discord_user_id);
      report.checked++;
      if (verdict === "unknown" || !guildId || !userId) {
        report.unknown++;
        continue;
      }
      if (verdict === "valid") {
        report.valid++;
        if (mode === "enforce" && grant.expiry_seen_at) await setSeen(grant, null);
        continue;
      }
      report.expired++;
      report.expiredByReason[verdict] = (report.expiredByReason[verdict] ?? 0) + 1;
      servers.add(guildId);
      if (mode === "report") continue;

      // A role granted again after the clock started gets a new clock.
      const seenAt = grant.expiry_seen_at && grant.expiry_seen_at > grant.granted_at ? grant.expiry_seen_at : null;
      if (!seenAt) await setSeen(grant, new Date(now()));
      if (!seenAt || now() - seenAt.getTime() < GRACE_DAYS * DAY_MS) {
        report.inGrace++;
        continue;
      }
      if (report.removed + report.removalFailed >= MAX_REMOVALS_PER_RUN) continue;
      if (await revokeSeal(guildId, userId).catch(() => false)) report.removed++;
      else report.removalFailed++;
    }
  }
  report.serversWithExpired = servers.size;
  return report;
}
