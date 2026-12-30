import { randomBytes, randomUUID } from "node:crypto";
import { ensureSchema, getDb } from "./db";
import {
  ensureIdentitySchema,
  findIdentityByLinkedAccount,
  getLinkedWalletAddress,
  hashSubject,
  listLinkedAccounts,
} from "./auth-identity";
import { PASS_REVALIDATION_DAYS, getPassForAddress, passNeedsRevalidation } from "./pass";
import { VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS, scoreToPct } from "./score";
import { scoreBandFromPoints } from "./webhooks";
import { emitWebhookEventDb, type WebhookQueueDbLike } from "./webhooks-queue-db";
import { normalizeAddress } from "./address";
import { sha256Scoped } from "./crypto";
import type { HumanCheckInput } from "./trust-engine";

/**
 * Re-exports of the canonical Verified Human thresholds (DUP-A2):
 * the bar lives in lib/score.ts; these names are kept so existing
 * importers keep working. Values unchanged: score 0.5, age 90 days.
 */
export { VERIFIED_HUMAN_MIN_SCORE, VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS } from "./score";

/**
 * Spiral ID — verification state store (review §3.1).
 *
 * One row per verification event in `v2_verifications`. The identity's
 * CURRENT state is the latest non-revoked, non-expired row per method.
 * New evidence appends a row; revocation appends a revocation (status
 * change on the row, never a delete). This is the shared writer P1's
 * state machine and P2's human check both use — the human-check route
 * writes through `recordVerification`, never through raw SQL.
 *
 * Anti-replay for antibot tokens lives in `v2_human_check_tokens`
 * (SHA-256 hash only, never the raw token), and the server-issued
 * single-use nonce for a human-check attempt in
 * `v2_human_check_nonces` (hash only, 10-minute TTL — same pattern
 * as `v2_identity_nonces`).
 *
 * Tables are additive (CREATE TABLE IF NOT EXISTS) and live in this
 * file's own DDL so lib/db.ts stays untouched.
 */

export type VerificationMethod = "wallet" | "antibot" | "social" | "passkey" | "google";
export type VerificationStatus = "passed" | "revoked" | "expired";

export interface VerificationRow {
  id: string;
  identityId: string;
  method: VerificationMethod;
  provider: string | null;
  status: VerificationStatus;
  /** Minimal, method-specific evidence (JSONB). Never a raw token. */
  evidence: Record<string, unknown> | null;
  passedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

const VERIFICATION_DDL = `
CREATE TABLE IF NOT EXISTS v2_verifications (
  id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  method TEXT NOT NULL,
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'passed',
  evidence JSONB,
  passed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_verifications_identity_idx
  ON v2_verifications (identity_id, passed_at DESC);
CREATE TABLE IF NOT EXISTS v2_human_check_tokens (
  token_hash TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_human_check_nonces (
  nonce_hash TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_human_check_nonces_identity_idx
  ON v2_human_check_nonces (identity_id);
-- P1 — cached current verification state on the identity (fast-read
-- cache only; enforcement always reads the fresh state from the
-- source rows via getVerificationState, never these columns).
ALTER TABLE v2_identities ADD COLUMN IF NOT EXISTS verification_state TEXT NOT NULL DEFAULT 'account';
ALTER TABLE v2_identities ADD COLUMN IF NOT EXISTS human_check_expires_at TIMESTAMPTZ;
ALTER TABLE v2_identities ADD COLUMN IF NOT EXISTS verified_human_since TIMESTAMPTZ;
`;

const globalForVerification = globalThis as unknown as {
  spiralVerificationSchemaReady?: Promise<void>;
};

/** Ensures the verification tables exist (additive only). Safe to call on every use. */
export async function ensureVerificationSchema(): Promise<ReturnType<typeof getDb>> {
  const db = getDb();
  if (!db) return null;
  // P1: the verification tables reference v2_identities, so the
  // identity tables must exist first — ensureIdentitySchema creates
  // them (and runs the central schema) before this file's DDL runs.
  await ensureIdentitySchema();
  await ensureSchema(db);
  globalForVerification.spiralVerificationSchemaReady ??= db
    .query(VERIFICATION_DDL)
    .then(() => undefined);
  try {
    await globalForVerification.spiralVerificationSchemaReady;
  } catch (error) {
    globalForVerification.spiralVerificationSchemaReady = undefined;
    throw error;
  }
  return db;
}

/** SHA-256 of a Turnstile token. The only token value ever stored. */
export function hashTurnstileToken(token: string): string {
  return sha256Scoped("human-check-token", token);
}

/** SHA-256 of a server-issued human-check nonce. The only nonce value ever stored. */
export function hashHumanCheckNonce(nonce: string): string {
  return sha256Scoped("human-check-nonce", nonce);
}

function rowToVerification(row: {
  id: string;
  identity_id: string;
  method: string;
  provider: string | null;
  status: string;
  evidence: Record<string, unknown> | null;
  passed_at: Date;
  expires_at: Date | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
}): VerificationRow {
  return {
    id: row.id,
    identityId: row.identity_id,
    method: row.method as VerificationMethod,
    provider: row.provider,
    status: row.status as VerificationStatus,
    evidence: row.evidence,
    passedAt: new Date(row.passed_at).toISOString(),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    revokeReason: row.revoke_reason,
  };
}

/**
 * Appends one verification event. The caller owns the meaning of the
 * evidence; the only rule enforced here is that it is minimal JSON
 * (no raw tokens, no raw IPs, no user-agent strings).
 */
export async function recordVerification(
  identityId: string,
  input: {
    method: VerificationMethod;
    provider?: string | null;
    evidence?: Record<string, unknown> | null;
    expiresAt?: Date | null;
  },
): Promise<VerificationRow> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureVerificationSchema();
  const { rows } = await db.query<{
    id: string;
    identity_id: string;
    method: string;
    provider: string | null;
    status: string;
    evidence: Record<string, unknown> | null;
    passed_at: Date;
    expires_at: Date | null;
    revoked_at: Date | null;
    revoke_reason: string | null;
  }>(
    `INSERT INTO v2_verifications (id, identity_id, method, provider, status, evidence, expires_at)
     VALUES ($1, $2, $3, $4, 'passed', $5, $6)
     RETURNING id, identity_id, method, provider, status, evidence,
       passed_at, expires_at, revoked_at, revoke_reason`,
    [
      randomUUID(),
      identityId,
      input.method,
      input.provider ?? null,
      input.evidence ? JSON.stringify(input.evidence) : null,
      input.expiresAt ? input.expiresAt.toISOString() : null,
    ],
  );
  return rowToVerification(rows[0]);
}

/** All verification rows for an identity, newest first. */
export async function listVerifications(identityId: string): Promise<VerificationRow[]> {
  const db = getDb();
  if (!db) return [];
  await ensureVerificationSchema();
  const { rows } = await db.query<{
    id: string;
    identity_id: string;
    method: string;
    provider: string | null;
    status: string;
    evidence: Record<string, unknown> | null;
    passed_at: Date;
    expires_at: Date | null;
    revoked_at: Date | null;
    revoke_reason: string | null;
  }>(
    `SELECT id, identity_id, method, provider, status, evidence,
       passed_at, expires_at, revoked_at, revoke_reason
     FROM v2_verifications WHERE identity_id = $1 ORDER BY passed_at DESC`,
    [identityId],
  );
  return rows.map(rowToVerification);
}

/**
 * Pure: the current human-check state derived from verification rows.
 * Passed only when the latest antibot row is still `passed` and its
 * expiry (when set) is in the future. An expired check falls back to
 * "not passed" — it is never auto-extended, and expiry is not a
 * revocation (the row stays for audit).
 */
export function humanCheckStateFromRows(
  rows: Pick<VerificationRow, "method" | "status" | "expiresAt" | "passedAt">[],
  nowMs = Date.now(),
): { humanCheckPassed: boolean; expiresAt: string | null; passedAt: string | null } {
  const latest = rows
    .filter((row) => row.method === "antibot")
    .sort((a, b) => new Date(b.passedAt).getTime() - new Date(a.passedAt).getTime())[0];
  if (!latest || latest.status !== "passed") {
    return { humanCheckPassed: false, expiresAt: null, passedAt: null };
  }
  if (latest.expiresAt && new Date(latest.expiresAt).getTime() <= nowMs) {
    return { humanCheckPassed: false, expiresAt: latest.expiresAt, passedAt: latest.passedAt };
  }
  return { humanCheckPassed: true, expiresAt: latest.expiresAt, passedAt: latest.passedAt };
}

/** The identity's current human-check state, read fresh from the DB. */
export async function getCurrentHumanCheck(identityId: string): Promise<{
  humanCheckPassed: boolean;
  expiresAt: string | null;
  passedAt: string | null;
}> {
  const rows = await listVerifications(identityId);
  return humanCheckStateFromRows(rows);
}

/**
 * Pure: the latest antibot row as a V2 `HumanCheckInput`, or null
 * when the identity has no antibot record at all.
 *
 * This is the bridge the shadow was missing (2026-12-21): the
 * shadow table has `human_check_known` / `human_check_fresh`
 * columns, but no call site ever passed a human check, so every
 * production row recorded known=false. The mapper returns the
 * record even when it is expired or revoked — freshness is the
 * engine's job (`humanCheckStatus`), not the reader's — so the
 * shadow can measure coverage AND staleness separately. Only the
 * provider name, pass/expiry timestamps and the revoked flag cross
 * over; no token, nonce or challenge ever leaves the store.
 */
export function humanCheckEvidenceFromRows(
  rows: Pick<
    VerificationRow,
    "method" | "provider" | "status" | "passedAt" | "expiresAt" | "revokedAt" | "revokeReason"
  >[],
): HumanCheckInput {
  const latest = rows
    .filter((row) => row.method === "antibot")
    .sort((a, b) => new Date(b.passedAt).getTime() - new Date(a.passedAt).getTime())[0];
  if (!latest) return null;
  return {
    provider: latest.provider ?? "antibot",
    passedAt: latest.passedAt,
    expiresAt: latest.expiresAt,
    revoked: latest.status === "revoked" || latest.revokedAt !== null,
    revokeReason: latest.revokeReason,
  };
}

/**
 * The identity's current human-check evidence for the V2 shadow,
 * read fresh from the DB. Returns null when there is no antibot
 * record (or the store is unreachable) — the shadow then records
 * humanCheckKnown=false, exactly as today. Best-effort by design:
 * callers wrap it in `.catch(() => null)` so a store outage can
 * never fail the verify/recheck itself.
 */
export async function getCurrentHumanCheckEvidence(
  identityId: string,
): Promise<HumanCheckInput> {
  const rows = await listVerifications(identityId).catch(() => [] as VerificationRow[]);
  return humanCheckEvidenceFromRows(rows);
}

// --- Human-check nonces -----------------------------------------------------
// Server-issued, single-use, 10-minute TTL — same pattern as
// v2_identity_nonces. The client fetches one (GET /api/auth/human-check)
// before rendering the Turnstile widget and posts it back with the
// token; the route consumes it. A nonce binds the attempt to the
// identity that was issued it.

export const HUMAN_CHECK_NONCE_TTL_MS = 10 * 60_000;

/** A passed human check is valid for 30 days (aligned with the
 *  social re-verification window), then it expires and must be
 *  re-taken. Expiry is never auto-extended.
 *  NOTE (M9): this 30-day period is INDEPENDENT of the other 30-day
 *  periods in the codebase (session lifetime in lib/session.ts,
 *  credential TTL in lib/credential.ts, Connect refresh-token TTL in
 *  lib/connect-server.ts) — same value, different domains. Do not
 *  change them together; each is decided on its own. */
export const HUMAN_CHECK_VALIDITY_DAYS = 30;

/** Expiry of a human check passed at `passedAt`: validity days after
 *  the pass. Single formula for both writers (recordHumanCheck here
 *  and POST /api/auth/human-check) so the two can never drift apart. */
export function humanCheckExpiresAt(passedAt: Date): Date {
  return new Date(passedAt.getTime() + HUMAN_CHECK_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
}

export async function issueHumanCheckNonce(identityId: string): Promise<string> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureVerificationSchema();
  const nonce = randomBytes(16).toString("hex");
  await db.query(
    "INSERT INTO v2_human_check_nonces (nonce_hash, identity_id) VALUES ($1, $2)",
    [hashHumanCheckNonce(nonce), identityId],
  );
  return nonce;
}

/**
 * Consumes (deletes) the nonce for this identity. Returns true only
 * when the nonce existed, belonged to this identity, and was fresh.
 * A consumed nonce can never be replayed.
 */
export async function consumeHumanCheckNonce(
  identityId: string,
  nonce: string,
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureVerificationSchema();
  const { rows } = await db.query<{ created_at: Date }>(
    `SELECT created_at FROM v2_human_check_nonces
     WHERE nonce_hash = $1 AND identity_id = $2`,
    [hashHumanCheckNonce(nonce), identityId],
  );
  const row = rows[0];
  if (!row) return false;
  await db.query("DELETE FROM v2_human_check_nonces WHERE nonce_hash = $1", [
    hashHumanCheckNonce(nonce),
  ]);
  return Date.now() - new Date(row.created_at).getTime() <= HUMAN_CHECK_NONCE_TTL_MS;
}

// --- Anti-replay for Turnstile tokens ---------------------------------------
// A Turnstile token is single-use by design (Cloudflare rejects a
// second siteverify of the same token), but we enforce it ourselves
// too: the hash is stored before the verification row is written, and
// a second presentation is a 409 + abuse strike, never a second pass.

/** True when this token hash was already used (by any identity). */
export async function isHumanCheckTokenReplay(tokenHash: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureVerificationSchema();
  const { rows } = await db.query<{ token_hash: string }>(
    "SELECT token_hash FROM v2_human_check_tokens WHERE token_hash = $1",
    [tokenHash],
  );
  return rows.length > 0;
}

/**
 * Records a token hash as used. Returns false when the hash was
 * already present (a concurrent replay lost the race — the caller
 * must treat that as a replay, not a pass).
 */
export async function claimHumanCheckToken(
  tokenHash: string,
  identityId: string,
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureVerificationSchema();
  const { rowCount } = await db.query(
    `INSERT INTO v2_human_check_tokens (token_hash, identity_id)
     VALUES ($1, $2) ON CONFLICT (token_hash) DO NOTHING`,
    [tokenHash, identityId],
  );
  return (rowCount ?? 0) > 0;
}

// --- P1: verification state machine -----------------------------------------
// A wallet signature proves control of a key, a passkey proves
// control of a device credential, Google proves control of a Google
// account, and an antibot challenge proves a browser session passed
// a vendor's checks at a moment in time. None of those, alone,
// proves a unique human. So verification is an explicit, persistent
// state machine on the identity — never a property inferred from
// "has a session" or "has a wallet" — and every badge names the
// evidence that earned it.
//
// States (review §2.4):
// - account            — identity exists, a login method proved control.
// - wallet-linked      — a wallet is linked by signature; on-chain
//                        evidence attached. Optional.
// - human-check-passed — a server-verified antibot challenge passed
//                        inside its validity window (30 days). Expires.
//                        Never "human, proven".
// - community-verified — Discord social seal (28/40, floors,
//                        low-value use only). Never Verified Human.
// - verified-human     — RESERVED. Option A (Dev-approved via the
//                        review): wallet linked AND on-chain score
//                        >= 50 AND a fresh human check passed AND the
//                        wallet's first-seen activity is >= 90 days
//                        old. Unknown wallet age caps, never fraud:
//                        it simply does not satisfy the age leg.
//
// Transition (grandfathering): wallets first verified BEFORE this
// bar existed keep their seal while their score is fresh — until
// the next 90-day pass revalidation. A revalidation that crosses
// the 90-day boundary ends grandfathering permanently (recorded on
// the wallet evidence row), and from then on the new bar applies.
// Seals are never revoked overnight and never silently reclassified.
// See TRUST-ENGINE.md ("Verified Human — new bar, 2026-12-18").
//
// Rules:
// - Evidence is append-only: new evidence appends a row; revocation
//   marks the latest row(s) `revoked` with a reason. Rows are never
//   updated in place to a "more verified" state.
// - The session JWT carries NO verification snapshot (see
//   lib/session.ts): every enforcement point reads fresh from the
//   DB through getVerificationState / getVerificationStateForSession.
// - No route may mark a user verified as a side effect of logging
//   in. Writers: POST /api/auth/verify and POST /api/auth/link/wallet
//   (wallet evidence), POST /api/auth/human-check (antibot evidence,
//   P2), DELETE /api/auth/linked (revocation on unlink).

export type VerificationStateName =
  | "account"
  | "human-check-passed"
  | "wallet-linked"
  | "verified-human"
  | "community-verified";

/**
 * Basic Verified — the wallet-free level (this worker, 2026-12-18):
 * an authenticated account (Google / passkey sign-in) that passed a
 * fresh server-verified antibot human check (30-day validity).
 * Honest meaning, nothing more: "authenticated account + antibot
 * check passed". It is NEVER "Verified Human" and never implies a
 * unique identity — the Verified Human bar (option A: wallet +
 * score >= 50 + fresh human check + wallet age >= 90 days) stays
 * reserved and optional. A basic credential/badge/API field/Connect
 * claim all carry this level name, never the Verified Human label.
 */
export const BASIC_LEVEL_NAME = "Basic Verified";
export const BASIC_LEVEL_DESCRIPTION =
  "Authenticated account + antibot check passed";

/** True when an identity currently holds the Basic Verified level:
 *  an authenticated account AND a fresh human check. Wallet
 *  evidence is irrelevant to it (a wallet-linked user with a fresh
 *  check holds it too); a revoked antibot row already makes the
 *  check fail, so revocation is reflected through humanCheckPassed,
 *  not through a separate flag here. */
export function isBasicVerified(input: {
  accountVerified: boolean;
  humanCheckPassed: boolean;
}): boolean {
  return input.accountVerified && input.humanCheckPassed;
}

export const VERIFICATION_STATE_LABELS: Record<VerificationStateName, string> = {
  account: "Account verified",
  "wallet-linked": "Wallet linked",
  "human-check-passed": "Human check passed",
  "community-verified": "Community Verified",
  "verified-human": "Verified Human",
};

/** First-seen date of the new Verified Human bar (option A). Wallets
 *  first verified before this are legacy/grandfathered candidates;
 *  wallets first verified after it must meet the bar from day one.
 *  Set to the deploy date (2026-12-18) so the bar applies from now —
 *  it was 2026-12-19, a day in the future, which grandfathered every
 *  wallet sealed until then (F2). */
export const VERIFIED_HUMAN_BAR_SINCE = new Date("2026-12-18T00:00:00.000Z");

/** Option A legs: on-chain score (0.5) and wallet age floor (90 days).
 *  Canonical values live in lib/score.ts — see the re-export above. */

export interface VerificationState {
  accountVerified: boolean;
  walletLinked: boolean;
  walletAddress: string | null;
  /** On-chain activity score 0-1 (null when no wallet/pass). */
  walletScore: number | null;
  /** Days since the wallet's first sent tx: the highest value recorded
   *  for it (null = unknown; unknown caps, never fraud). */
  walletAgeDays: number | null;
  walletAgeKnown: boolean;
  humanCheckPassed: boolean;
  humanCheckExpiresAt: string | null;
  /** Basic Verified: authenticated account + a fresh human check.
   *  Never "Verified Human", never unique identity — see
   *  BASIC_LEVEL_NAME above. */
  basicVerified: boolean;
  communityVerified: boolean;
  verifiedHuman: boolean;
  /** Legacy seal kept until the next 90-day pass revalidation. */
  grandfathered: boolean;
  /** When grandfathering lapses if the score is not revalidated. */
  grandfatheredUntil: string | null;
  /** Methods whose latest verification row is revoked. */
  revokedMethods: string[];
  /** True when any method was revoked. Discord grant checks refuse
   *  on any revocation; credential minting and ZK commitments
   *  refuse only when the revocation also drops `verifiedHuman`
   *  (a non-wallet revocation leaves the wallet seal standing —
   *  see `credentialEligibility`, OBS-C2). */
  revoked: boolean;
  /** What is still missing for the Verified Human bar (option A),
   *  in order: "wallet" | "score" | "human-check" | "wallet-age". */
  missing: string[];
  state: VerificationStateName;
}

export interface VerificationEvidenceInput {
  walletLinked: boolean;
  walletAddress: string | null;
  walletScore: number | null;
  /** v2_users.is_verified — the wallet score seal (activity only). */
  walletSealed: boolean;
  walletAgeDays: number | null;
  /** v2_users.created_at — when the wallet was first verified here. */
  walletFirstSeenAt: string | null;
  /** v2_users.updated_at — when the score was last written. */
  walletScoreUpdatedAt: string | null;
  /** True when a revalidation crossed the 90-day boundary
   *  (recorded on a wallet evidence row). Ends grandfathering
   *  permanently. */
  walletRevalidatedAfterStale: boolean;
  humanCheckPassed: boolean;
  humanCheckExpiresAt: string | null;
  communityVerified: boolean;
  revokedMethods: string[];
}

/**
 * Pure: the Verified Human decision from evidence. No DB, no RPC —
 * the same function the DB reader and the tests use, so the bar
 * cannot drift between them.
 */
export function computeVerificationState(
  input: VerificationEvidenceInput,
  nowMs = Date.now(),
): VerificationState {
  const humanCheckPassed =
    input.humanCheckPassed &&
    (input.humanCheckExpiresAt === null ||
      new Date(input.humanCheckExpiresAt).getTime() > nowMs);
  const humanCheckExpiresAt = humanCheckPassed ? input.humanCheckExpiresAt : null;
  const needsRevalidation = passNeedsRevalidation(input.walletScoreUpdatedAt, nowMs);
  const grandfatheredUntil =
    input.walletScoreUpdatedAt && !Number.isNaN(new Date(input.walletScoreUpdatedAt).getTime())
      ? new Date(
          new Date(input.walletScoreUpdatedAt).getTime() +
            PASS_REVALIDATION_DAYS * 24 * 60 * 60 * 1000,
        ).toISOString()
      : null;
  const isLegacyWallet =
    input.walletFirstSeenAt !== null &&
    new Date(input.walletFirstSeenAt).getTime() < VERIFIED_HUMAN_BAR_SINCE.getTime();
  // Grandfathering: a wallet first verified before the new bar keeps
  // its seal while its score is fresh. It ends at the next 90-day
  // revalidation (score goes stale) or the first revalidation that
  // crosses that boundary — never overnight, never silently.
  // Revocation kills the wallet evidence outright (F3): a revoked
  // wallet can neither keep a grandfathered seal nor meet bar A.
  const walletRevoked = input.revokedMethods.includes("wallet");
  const grandfathered =
    input.walletSealed &&
    isLegacyWallet &&
    !needsRevalidation &&
    !input.walletRevalidatedAfterStale &&
    !walletRevoked;
  const barAMet =
    input.walletLinked &&
    input.walletSealed &&
    humanCheckPassed &&
    input.walletAgeDays !== null &&
    input.walletAgeDays >= VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS &&
    !walletRevoked;
  const verifiedHuman = grandfathered || barAMet;
  const revokedMethods = [...input.revokedMethods];

  const missing: string[] = [];
  if (!verifiedHuman) {
    if (!input.walletLinked) missing.push("wallet");
    else if (!input.walletSealed) missing.push("score");
    else if (!humanCheckPassed) missing.push("human-check");
    else if (input.walletAgeDays === null || input.walletAgeDays < VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS) {
      missing.push("wallet-age");
    }
  }

  let state: VerificationStateName = "account";
  if (verifiedHuman) state = "verified-human";
  else if (input.communityVerified) state = "community-verified";
  else if (humanCheckPassed) state = "human-check-passed";
  else if (input.walletLinked) state = "wallet-linked";

  return {
    accountVerified: true,
    walletLinked: input.walletLinked,
    walletAddress: input.walletAddress,
    walletScore: input.walletScore,
    walletAgeDays: input.walletAgeDays,
    walletAgeKnown: input.walletAgeDays !== null,
    humanCheckPassed,
    humanCheckExpiresAt,
    basicVerified: isBasicVerified({ accountVerified: true, humanCheckPassed }),
    communityVerified: input.communityVerified,
    verifiedHuman,
    grandfathered,
    grandfatheredUntil,
    revokedMethods,
    revoked: revokedMethods.length > 0,
    missing,
    state,
  };
}

/** The state for "no identity, no wallet": nothing verified. */
export function emptyVerificationState(): VerificationState {
  return {
    accountVerified: false,
    walletLinked: false,
    walletAddress: null,
    walletScore: null,
    walletAgeDays: null,
    walletAgeKnown: false,
    humanCheckPassed: false,
    humanCheckExpiresAt: null,
    basicVerified: false,
    communityVerified: false,
    verifiedHuman: false,
    grandfathered: false,
    grandfatheredUntil: null,
    revokedMethods: [],
    revoked: false,
    missing: ["wallet"],
    state: "account",
  };
}

/**
 * The `verification.*` object the public API returns alongside
 * `verifiedHuman` (review §2.4). Pure, so the API shape is tested
 * without a database.
 *
 * Basic Verified (2026-12-18): `basicVerified` is true when the
 * identity holds an authenticated account + a fresh human check.
 * It is additive — every field that existed before keeps its
 * meaning, and `verifiedHuman` semantics are unchanged.
 */
export function publicVerificationFields(state: VerificationState): {
  accountVerified: boolean;
  walletLinked: boolean;
  humanCheckPassed: boolean;
  humanCheckExpiresAt: string | null;
  basicVerified: boolean;
  communityVerified: boolean;
} {
  return {
    accountVerified: state.accountVerified,
    walletLinked: state.walletLinked,
    humanCheckPassed: state.humanCheckPassed,
    humanCheckExpiresAt: state.humanCheckExpiresAt,
    basicVerified: state.basicVerified,
    communityVerified: state.communityVerified,
  };
}

/**
 * The verification state as a session response may carry it: every
 * field the dashboard needs (state, verifiedHuman, grandfathered,
 * grandfatheredUntil, missing, ...), but never the full wallet
 * address — the masked wallet travels separately as `maskedWallet`
 * (see /api/auth/me, whose docstring promises "never the full
 * address"). The raw state keeps `walletAddress` for server-side
 * decisions only; any route returning a VerificationState to the
 * client must go through this. Pure, so the shape is tested without
 * a database.
 */
export type SessionVerificationState = Omit<VerificationState, "walletAddress">;

export function sessionVerificationFields(state: VerificationState): SessionVerificationState {
  const { walletAddress: _walletAddress, ...safe } = state;
  void _walletAddress;
  return safe;
}

/** The identity a wallet address is linked to, if any. */
export async function identityIdForWalletAddress(
  address: string,
): Promise<string | null> {
  const identity = await findIdentityByLinkedAccount("wallet", hashSubject(address)).catch(
    () => null,
  );
  return identity?.id ?? null;
}

export interface WalletUserRow {
  score: number;
  is_verified: boolean;
  created_at: Date;
  updated_at: Date;
}

async function readWalletUser(address: string): Promise<WalletUserRow | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db).catch(() => null);
  const { rows } = await db
    .query<WalletUserRow>(
      "SELECT score, is_verified, created_at, updated_at FROM v2_users WHERE address = $1",
      [normalizeAddress(address)],
    )
    .catch(() => ({ rows: [] as WalletUserRow[] }));
  return rows[0] ?? null;
}

async function readCommunityVerified(walletAddress: string | null): Promise<boolean> {
  if (!walletAddress) return false;
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db).catch(() => null);
  const { rows } = await db
    .query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM v2_social_passes sp
       JOIN v2_social_discord_links sdl ON sdl.social_pass_id = sp.id
       JOIN v2_discord_links dl ON dl.discord_user_id_hash = sdl.discord_user_id_hash
       JOIN v2_passes p ON p.id = dl.pass_id
       WHERE p.address = $1 AND sp.is_sealed`,
      [normalizeAddress(walletAddress)],
    )
    .catch(() => ({ rows: [{ n: "0" }] }));
  return Number(rows[0]?.n ?? 0) > 0;
}

/**
 * What a successful wallet sign-in does to a legacy seal (see
 * "Transition (grandfathering)" above) when the score was older than
 * the revalidation period:
 * - false: the seal ends for good and the current bar applies.
 * - true: the owner's sign-in renews it.
 * This constant is the whole decision. A Recheck of a stale score ends
 * the legacy seal either way.
 */
export const SIGN_IN_KEEPS_STALE_LEGACY_SEAL: boolean = false;

/** `scoreUpdatedAt` is the score date from before the sign-in. */
export function signInEndsLegacySeal(
  scoreUpdatedAt: Date | string | null | undefined,
  nowMs = Date.now(),
  keepsStaleSeal = SIGN_IN_KEEPS_STALE_LEGACY_SEAL,
): boolean {
  return !keepsStaleSeal && passNeedsRevalidation(scoreUpdatedAt, nowMs);
}

/**
 * The wallet evidence rows that describe the identity's linked wallet,
 * newest first. Rows do not name their wallet, so older ones count only
 * when a single wallet is linked and they were recorded after it was;
 * otherwise only the newest row does.
 */
async function currentWalletRows(
  identityId: string,
  rows: VerificationRow[],
): Promise<VerificationRow[]> {
  const walletRows = rows.filter((row) => row.method === "wallet");
  const latest = walletRows.slice(0, 1);
  if (walletRows.length < 2 || latest[0].status !== "passed") return latest;
  const wallets = (await listLinkedAccounts(identityId).catch(() => [])).filter(
    (account) => account.provider === "wallet",
  );
  if (wallets.length !== 1) return latest;
  const linkedMs = new Date(wallets[0].createdAt).getTime();
  return walletRows.filter(
    (row, index) =>
      index === 0 || (row.status === "passed" && new Date(row.passedAt).getTime() >= linkedMs),
  );
}

/** Highest wallet age recorded in these rows. First activity never
 *  moves later, so a failed or partial lookup cannot lower it. */
function knownWalletAgeDays(rows: VerificationRow[]): number | null {
  const ages = rows
    .map((row) => row.evidence?.ageDays)
    .filter((age): age is number => typeof age === "number" && Number.isFinite(age));
  return ages.length > 0 ? Math.max(...ages) : null;
}

/** An identity's state from the rows its reader fetched. */
export async function verificationStateFromRows(
  input: {
    rows: VerificationRow[];
    walletAddress: string | null;
    user: WalletUserRow | null;
    communityVerified: boolean;
    identityId?: string | null;
  },
  nowMs = Date.now(),
): Promise<VerificationState> {
  const { rows, walletAddress, user, communityVerified, identityId } = input;
  const latestByMethod = new Map<string, VerificationRow>();
  for (const row of rows) {
    if (!latestByMethod.has(row.method)) latestByMethod.set(row.method, row);
  }
  const revokedMethods = [...latestByMethod.entries()]
    .filter(([, row]) => row.status === "revoked")
    .map(([method]) => method);
  const humanCheck = humanCheckStateFromRows(rows, nowMs);
  const walletRows = identityId
    ? await currentWalletRows(identityId, rows)
    : rows.filter((row) => row.method === "wallet").slice(0, 1);
  const walletAgeDays = knownWalletAgeDays(walletRows);
  const walletRevalidatedAfterStale = walletRows.some(
    (row) => row.evidence?.revalidatedAfterStale === true,
  );

  return computeVerificationState(
    {
      walletLinked: walletAddress !== null,
      walletAddress,
      walletScore: user ? Number(user.score) || 0 : null,
      walletSealed: user ? Boolean(user.is_verified) : false,
      walletAgeDays,
      walletFirstSeenAt: user ? new Date(user.created_at).toISOString() : null,
      walletScoreUpdatedAt: user ? new Date(user.updated_at).toISOString() : null,
      walletRevalidatedAfterStale,
      humanCheckPassed: humanCheck.humanCheckPassed,
      humanCheckExpiresAt: humanCheck.expiresAt,
      communityVerified,
      revokedMethods,
    },
    nowMs,
  );
}

/**
 * Fresh verification state for an identity, read from the DB.
 * Never trusts the session JWT: the JWT carries no verification
 * snapshot at all (see lib/session.ts).
 */
export async function getVerificationState(
  identityId: string,
  nowMs = Date.now(),
): Promise<VerificationState> {
  const rows = await listVerifications(identityId).catch(() => [] as VerificationRow[]);
  const walletAddress = await getLinkedWalletAddress(identityId).catch(() => null);
  const user = walletAddress ? await readWalletUser(walletAddress) : null;
  const communityVerified = await readCommunityVerified(walletAddress);
  return verificationStateFromRows(
    { rows, walletAddress, user, communityVerified, identityId },
    nowMs,
  );
}

/**
 * Verification state for a wallet address: the identity behind it
 * when one exists, else the legacy wallet row (a wallet first
 * verified before the new bar, with no identity yet, keeps its
 * grandfathered seal — see computeVerificationState).
 */
export async function getVerificationStateForWalletAddress(
  address: string,
  nowMs = Date.now(),
): Promise<VerificationState> {
  const identityId = await identityIdForWalletAddress(address).catch(() => null);
  if (identityId) return getVerificationState(identityId, nowMs);
  const user = await readWalletUser(address);
  if (!user) return emptyVerificationState();
  return computeVerificationState(
    {
      walletLinked: false,
      walletAddress: normalizeAddress(address),
      walletScore: Number(user.score) || 0,
      walletSealed: Boolean(user.is_verified),
      walletAgeDays: null,
      walletFirstSeenAt: new Date(user.created_at).toISOString(),
      walletScoreUpdatedAt: new Date(user.updated_at).toISOString(),
      walletRevalidatedAfterStale: false,
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      communityVerified: false,
      revokedMethods: [],
    },
    nowMs,
  );
}

/**
 * Verification state for a session: identity sessions read by
 * identity id; wallet-only sessions (no identity row yet) read by
 * wallet address — the legacy path above. Used by the dashboard,
 * /verify, the API, credential minting and Discord grant checks.
 */
export async function getVerificationStateForSession(
  session: { identityId?: string; address?: string } | null,
  nowMs = Date.now(),
): Promise<VerificationState> {
  if (!session) return emptyVerificationState();
  if (session.identityId) return getVerificationState(session.identityId, nowMs);
  if (session.address) return getVerificationStateForWalletAddress(session.address, nowMs);
  return emptyVerificationState();
}

/** The wallet address behind a pass id (Discord grant checks). */
export async function getWalletAddressForPass(passId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db).catch(() => null);
  const { rows } = await db
    .query<{ address: string }>("SELECT address FROM v2_passes WHERE id = $1", [passId])
    .catch(() => ({ rows: [] as { address: string }[] }));
  return rows[0]?.address ? normalizeAddress(rows[0].address) : null;
}

/**
 * Revocation check for Discord grant decisions (review §2.4: a
 * revocation must propagate to the Discord role). The Discord role
 * itself now requires the full Verified Human bar
 * (getVerificationStateForWalletAddress + decideVerifiedHumanGrant);
 * this helper is only the revocation leg of that decision, kept for
 * callers that need the revoked flag on its own (e.g. /check
 * display). Best-effort: a lookup failure returns false so a
 * verification-store outage never blocks Discord grants.
 */
export async function isVerificationRevokedForWalletAddress(
  address: string,
): Promise<boolean> {
  try {
    const state = await getVerificationStateForWalletAddress(address);
    return state.revoked;
  } catch {
    return false;
  }
}

/**
 * Records wallet evidence for an identity (verify / link-wallet /
 * recheck). Best-effort: a verification-store failure must never
 * fail the verify/link itself. `ageDays` comes from the wallet-age
 * lookup that already runs beside the score read; null means
 * unknown (caps, never fraud). `revalidatedAfterStale` marks a
 * revalidation that crossed the 90-day boundary — it ends
 * grandfathering permanently.
 */
export async function recordWalletVerification(
  identityId: string,
  input: {
    score?: number | null;
    ageDays?: number | null;
    revalidatedAfterStale?: boolean;
    linkedVia?: string;
  },
): Promise<string | null> {
  try {
    const row = await recordVerification(identityId, {
      method: "wallet",
      provider: "evm",
      evidence: {
        ...(typeof input.score === "number" ? { score: input.score } : {}),
        ...(typeof input.ageDays === "number" ? { ageDays: input.ageDays } : {}),
        ...(input.revalidatedAfterStale ? { revalidatedAfterStale: true } : {}),
        ...(input.linkedVia ? { linkedVia: input.linkedVia } : {}),
      },
    });
    await recomputeIdentityVerification(identityId).catch(() => null);
    return row.id;
  } catch {
    return null;
  }
}

/**
 * Records a passed antibot human check (called by P2's
 * POST /api/auth/human-check after server-side vendor verification).
 * The token hash is claimed first, so a replayed token can never
 * record twice — see claimHumanCheckToken.
 */
export async function recordHumanCheck(
  identityId: string,
  input: { provider: string; tokenHash: string; passedAt?: Date },
): Promise<string | null> {
  try {
    const claimed = await claimHumanCheckToken(input.tokenHash, identityId);
    if (!claimed) return null;
    const passedAt = input.passedAt ?? new Date();
    const expiresAt = humanCheckExpiresAt(passedAt);
    const row = await recordVerification(identityId, {
      method: "antibot",
      provider: input.provider,
      evidence: { tokenHash: input.tokenHash },
      expiresAt,
    });
    await recomputeIdentityVerification(identityId).catch(() => null);
    return row.id;
  } catch {
    return null;
  }
}

/**
 * Revokes the latest passed row(s) for a method — e.g. wallet unlink
 * revokes the wallet evidence. The seal is recomputed everywhere
 * from the fresh state; nothing is deleted, so the history stays
 * auditable. Returns false when nothing was revoked.
 */
export async function revokeVerification(
  identityId: string,
  method: VerificationMethod,
  reason: string,
): Promise<boolean> {
  const db = await ensureVerificationSchema().catch(() => null);
  if (!db) return false;
  const { rowCount } = await db
    .query(
      `UPDATE v2_verifications
       SET status = 'revoked', revoked_at = now(), revoke_reason = $3
       WHERE identity_id = $1 AND method = $2 AND status = 'passed'`,
      [identityId, method, reason],
    )
    .catch(() => ({ rowCount: 0 }));
  await recomputeIdentityVerification(identityId).catch(() => null);
  const revoked = (rowCount ?? 0) > 0;
  if (revoked) {
    // Phase 5 — webhook emission (fail-open logging only; never
    // blocks the revocation). The seal is gone, so the revocation
    // event fires when the identity has a public pass.
    void emitRevocationWebhook(identityId, db).catch(() => undefined);
  }
  return revoked;
}

/**
 * Phase 5 — fail-open webhook emission for a verification
 * revocation. Resolves the identity's public pass (a private pass
 * emits nothing) and its stored score band. Any failure is
 * swallowed: webhooks never break the revocation flow. Phase 6: the
 * db handle is threaded through so the event is also enqueued in
 * the persistent queue when delivery is enabled (disabled by
 * default — with no endpoints configured this is exactly the old
 * fail-open log call).
 */
async function emitRevocationWebhook(identityId: string, db: WebhookQueueDbLike | null): Promise<void> {
  const walletAddress = await getLinkedWalletAddress(identityId).catch(() => null);
  if (!walletAddress) return;
  const pass = await getPassForAddress(walletAddress).catch(() => null);
  if (!pass || !pass.isPublic) return;
  await emitWebhookEventDb(db, {
    type: "verification.revoked",
    passId: pass.id,
    handle: pass.handle,
    seal: "none",
    scoreBand: scoreBandFromPoints(scoreToPct(pass.score)),
    isPublic: true,
  });
}

/**
 * Recomputes the cached verification columns on v2_identities from
 * the source rows. The columns are a fast-read cache only — every
 * enforcement point reads the fresh state via getVerificationState,
 * never these columns.
 */
export async function recomputeIdentityVerification(identityId: string): Promise<void> {
  const db = await ensureVerificationSchema().catch(() => null);
  if (!db) return;
  const state = await getVerificationState(identityId);
  await db
    .query(
      `UPDATE v2_identities
       SET verification_state = $2,
           human_check_expires_at = $3,
           verified_human_since = CASE
             WHEN $4 THEN COALESCE(verified_human_since, now())
             ELSE NULL END,
           updated_at = now()
       WHERE id = $1`,
      [identityId, state.state, state.humanCheckExpiresAt, state.verifiedHuman],
    )
    .catch(() => null);
}
