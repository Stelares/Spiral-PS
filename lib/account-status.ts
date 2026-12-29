/**
 * Read-only account facts for the signed-in user's own dashboard:
 * human-check freshness, recent verification evidence, recovery codes
 * left, Discord link and the live ZK commitment.
 *
 * Only statuses, counts and dates leave this module. Never add
 * evidence payloads, revocation reasons, hashes, Discord ids or
 * server ids here, and never anything from the anti-Sybil config or
 * the shadow Trust Engine.
 *
 * Every part is read on its own: a part that could not be read is
 * reported in `unavailable`, so the UI can say "could not load"
 * instead of showing "none".
 */
import { RECOVERY_CODE_TTL_MS, ensureIdentitySchema } from "./auth-identity";
import type { AccountStatus, HumanCheckFacts, VerificationEvent } from "./dashboard-status";
import { ensureSchema, getDb } from "./db";
import { getIdentityLinkByIdentity, getLinkByPass } from "./discord";
import { getPassForAddress } from "./pass";
import type { SessionData } from "./session";
import { listVerifications, type VerificationRow } from "./verification";
import { passHash } from "./zk";

const HISTORY_LIMIT = 6;

type DatedRow = Pick<
  VerificationRow,
  "method" | "status" | "passedAt" | "expiresAt" | "revokedAt"
>;

/** Pure: the latest human check, keeping "expired" apart from "never". */
export function humanCheckFacts(rows: DatedRow[], nowMs = Date.now()): HumanCheckFacts {
  const latest = newestFirst(rows.filter((row) => row.method === "antibot"))[0];
  if (!latest) return { status: "none", passedAt: null, expiresAt: null };
  return {
    status: eventStatus(latest, nowMs),
    passedAt: latest.passedAt,
    expiresAt: latest.expiresAt,
  };
}

/** Pure: the newest verification rows, reduced to method, status and dates. */
export function verificationEvents(
  rows: DatedRow[],
  nowMs = Date.now(),
  limit = HISTORY_LIMIT,
): VerificationEvent[] {
  return newestFirst(rows)
    .slice(0, limit)
    .map((row) => ({
      method: row.method,
      status: eventStatus(row, nowMs),
      passedAt: row.passedAt,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
    }));
}

function newestFirst(rows: DatedRow[]): DatedRow[] {
  return [...rows].sort((a, b) => Date.parse(b.passedAt) - Date.parse(a.passedAt));
}

function eventStatus(row: DatedRow, nowMs: number): "passed" | "expired" | "revoked" {
  if (row.status === "revoked") return "revoked";
  if (row.status === "expired") return "expired";
  if (row.expiresAt && Date.parse(row.expiresAt) <= nowMs) return "expired";
  return "passed";
}

async function readRecovery(identityId: string): Promise<AccountStatus["recovery"]> {
  const db = getDb();
  if (!db) throw new Error("no database");
  await ensureIdentitySchema();
  const { rows } = await db.query<{ remaining: number; generated_at: Date | null }>(
    `SELECT COUNT(*) FILTER (WHERE used_at IS NULL AND created_at > $2)::int AS remaining,
            MAX(created_at) AS generated_at
     FROM v2_recovery_codes WHERE identity_id = $1`,
    [identityId, new Date(Date.now() - RECOVERY_CODE_TTL_MS)],
  );
  return {
    remaining: rows[0]?.remaining ?? 0,
    generatedAt: rows[0]?.generated_at?.toISOString() ?? null,
  };
}

async function readDiscord(
  passId: string | null,
  identityId: string | null,
): Promise<AccountStatus["discord"]> {
  const db = getDb();
  if (!db) throw new Error("no database");
  await ensureSchema(db);
  const passLink = passId ? await getLinkByPass(passId) : null;
  const link = passLink ?? (identityId ? await getIdentityLinkByIdentity(identityId) : null);
  if (!link) return null;
  // Grants store the pass id, or "identity:<id>" for a wallet-free link
  // (app/api/discord/link/route.ts).
  const { rows } = await db.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM v2_discord_grants WHERE pass_id = $1",
    [passLink ? passId : `identity:${identityId}`],
  );
  return {
    kind: passLink ? "pass" : "identity",
    linkedAt: link.createdAt,
    activeRoles: rows[0]?.n ?? 0,
  };
}

async function readZkCommitment(passId: string): Promise<AccountStatus["zkCommitment"]> {
  const db = getDb();
  if (!db) throw new Error("no database");
  await ensureSchema(db);
  const { rows } = await db.query<{ expires_at: Date }>(
    "SELECT expires_at FROM v2_zk_commitments WHERE pass_hash = $1 AND expires_at > now()",
    [passHash(passId)],
  );
  return rows[0] ? { expiresAt: rows[0].expires_at.toISOString() } : null;
}

export async function getAccountStatus(
  session: Pick<SessionData, "address" | "identityId">,
): Promise<AccountStatus> {
  const identityId = session.identityId ?? null;
  const unavailable: AccountStatus["unavailable"] = [];
  const guard = async <T>(part: AccountStatus["unavailable"][number], read: Promise<T>) => {
    try {
      return await read;
    } catch (error) {
      console.error(`[account-status] ${part} read failed`, (error as Error)?.message);
      unavailable.push(part);
      return null;
    }
  };
  if (!getDb()) {
    return {
      hasIdentity: identityId !== null,
      humanCheck: null,
      history: [],
      recovery: null,
      discord: null,
      zkCommitment: null,
      unavailable: ["verifications", "recovery", "discord", "zk"],
    };
  }

  const pass = session.address ? await getPassForAddress(session.address) : null;
  const [rows, recovery, discord, zkCommitment] = await Promise.all([
    identityId ? guard("verifications", listVerifications(identityId)) : null,
    identityId ? guard("recovery", readRecovery(identityId)) : null,
    guard("discord", readDiscord(pass?.id ?? null, identityId)),
    pass ? guard("zk", readZkCommitment(pass.id)) : null,
  ]);
  return {
    hasIdentity: identityId !== null,
    humanCheck: rows ? humanCheckFacts(rows) : null,
    history: rows ? verificationEvents(rows) : [],
    recovery,
    discord,
    zkCommitment,
    unavailable,
  };
}
