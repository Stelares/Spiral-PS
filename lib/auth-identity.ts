import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { ensureSchema, getDb } from "./db";
import { decryptField, encryptField } from "./crypto";

/**
 * Spiral ID — identity model (functional auth, slice A).
 *
 * An identity is the person; login methods attach to it. The wallet is
 * one login method among others (Google, Apple, passkey), not the
 * identity itself. Email is NEVER a join key: providers are linked only
 * by an explicit, authenticated link call, and only a SHA-256 hash of
 * the provider subject is stored — never the raw subject or email.
 *
 * Tables are additive (`v2_` prefix, CREATE TABLE IF NOT EXISTS) and
 * live in this file's own DDL so parallel slices never conflict and
 * lib/db.ts stays untouched.
 */

export type IdentityProvider = "google" | "apple" | "passkey" | "wallet";

export const IDENTITY_PROVIDERS: readonly IdentityProvider[] = [
  "google",
  "apple",
  "passkey",
  "wallet",
];

export function isIdentityProvider(value: unknown): value is IdentityProvider {
  return (
    typeof value === "string" &&
    (IDENTITY_PROVIDERS as readonly string[]).includes(value)
  );
}

export interface Identity {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface LinkedAccount {
  id: string;
  identityId: string;
  provider: IdentityProvider;
  /** Masked display only (e.g. "0x742d…f44e", "g•••@•••.com"). Never a raw email/subject. */
  display: string | null;
  createdAt: string;
}

const IDENTITY_DDL = `
CREATE TABLE IF NOT EXISTS v2_identities (
  id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_linked_accounts (
  id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  provider TEXT NOT NULL,
  provider_subject_hash TEXT NOT NULL,
  display TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_subject_hash),
  UNIQUE (identity_id, provider, provider_subject_hash)
);
CREATE INDEX IF NOT EXISTS v2_linked_accounts_identity_idx
  ON v2_linked_accounts (identity_id);
-- Reconciliation (functional auth): a linked wallet's full address is
-- stored encrypted (AES-256-GCM via encryptField) so a Google/Apple/
-- passkey-only sign-in can restore the wallet address — and the seal —
-- without re-signing. The masked display alone cannot do that.
-- Only the wallet provider ever carries a secret; other providers
-- store only the subject hash.
ALTER TABLE v2_linked_accounts ADD COLUMN IF NOT EXISTS secret_encrypted TEXT;
CREATE TABLE IF NOT EXISTS v2_recovery_codes (
  id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (identity_id, code_hash)
);
CREATE INDEX IF NOT EXISTS v2_recovery_codes_identity_idx
  ON v2_recovery_codes (identity_id);
CREATE TABLE IF NOT EXISTS v2_identity_nonces (
  id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  address TEXT NOT NULL,
  nonce TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_identity_nonces_identity_idx
  ON v2_identity_nonces (identity_id);
`;

const globalForIdentity = globalThis as unknown as { spiralIdentitySchemaReady?: Promise<unknown> };

/** Ensures the identity tables exist (additive only). Safe to call on every use. */
export async function ensureIdentitySchema(): Promise<ReturnType<typeof getDb>> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  // Stage 3: the DDL used to re-run on EVERY call (an extra round-trip
  // on every auth request, warm or cold). Cache it like the other
  // ensure*Schema helpers; a failure clears the cache so the next call
  // retries instead of caching a broken state.
  globalForIdentity.spiralIdentitySchemaReady ??= db.query(IDENTITY_DDL);
  try {
    await globalForIdentity.spiralIdentitySchemaReady;
  } catch (error) {
    globalForIdentity.spiralIdentitySchemaReady = undefined;
    throw error;
  }
  return db;
}

/** SHA-256 of the normalized provider subject. The only subject value ever stored. */
export function hashSubject(subject: string): string {
  return createHash("sha256").update(subject.trim().toLowerCase()).digest("hex");
}

/** Recovery-code helpers (pure). Codes are shown once; only hashes are stored. */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, "").toLowerCase();
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest("hex");
}

/** One printable recovery code: 4 groups of 4 hex chars (e.g. "a3f9-41bc-88d2-0e71"). */
export function newRecoveryCode(): string {
  const hex = randomBytes(8).toString("hex");
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

/** Pure: 10 fresh, distinct recovery codes. */
export function generateRecoveryCodePlaintexts(): string[] {
  const codes = new Set<string>();
  while (codes.size < 10) codes.add(newRecoveryCode());
  return [...codes];
}

/** Pure: is this the identity's last login method? Refuse to unlink it. */
export function isLastLoginMethod(linkedCount: number): boolean {
  return linkedCount <= 1;
}

export function newIdentityId(): string {
  return `identity_${randomBytes(16).toString("hex")}`;
}

function dbRequired() {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  return db;
}

export class IdentityError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function rowToIdentity(row: { id: string; created_at: Date; updated_at: Date }): Identity {
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function rowToLinkedAccount(row: {
  id: string;
  identity_id: string;
  provider: string;
  display: string | null;
  created_at: Date;
}): LinkedAccount {
  return {
    id: row.id,
    identityId: row.identity_id,
    provider: row.provider as IdentityProvider,
    display: row.display,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Creates a fresh, empty identity. Nothing is merged or looked up by email. */
export async function createIdentity(): Promise<Identity> {
  const db = dbRequired();
  await ensureIdentitySchema();
  const id = newIdentityId();
  const { rows } = await db.query<{ id: string; created_at: Date; updated_at: Date }>(
    "INSERT INTO v2_identities (id) VALUES ($1) RETURNING id, created_at, updated_at",
    [id],
  );
  return rowToIdentity(rows[0]);
}

export async function getIdentityById(id: string): Promise<Identity | null> {
  const db = getDb();
  if (!db) return null;
  await ensureIdentitySchema();
  const { rows } = await db.query<{ id: string; created_at: Date; updated_at: Date }>(
    "SELECT id, created_at, updated_at FROM v2_identities WHERE id = $1",
    [id],
  );
  return rows[0] ? rowToIdentity(rows[0]) : null;
}

/**
 * Finds the identity a provider account is linked to, by subject hash.
 * Never matches on email: the caller must already hold the provider
 * subject (e.g. a verified Google `sub` or wallet address).
 */
export async function findIdentityByLinkedAccount(
  provider: IdentityProvider,
  subjectHash: string,
): Promise<Identity | null> {
  const db = getDb();
  if (!db) return null;
  await ensureIdentitySchema();
  const { rows } = await db.query<{ id: string; created_at: Date; updated_at: Date }>(
    `SELECT i.id, i.created_at, i.updated_at FROM v2_identities i
     JOIN v2_linked_accounts l ON l.identity_id = i.id
     WHERE l.provider = $1 AND l.provider_subject_hash = $2`,
    [provider, subjectHash],
  );
  return rows[0] ? rowToIdentity(rows[0]) : null;
}

/**
 * Links a provider account to an identity. The caller must already be
 * authenticated as that identity (identityId is passed explicitly).
 * No auto-merge: if the provider account is linked to a DIFFERENT
 * identity, this throws ALREADY_LINKED (409) instead of merging.
 * Linking the same account to the same identity is idempotent.
 */
export async function linkAccount(
  identityId: string,
  provider: IdentityProvider,
  subjectHash: string,
  display: string | null,
  opts?: { secret?: string },
): Promise<LinkedAccount> {
  const db = dbRequired();
  await ensureIdentitySchema();
  const identity = await getIdentityById(identityId);
  if (!identity) throw new IdentityError("IDENTITY_NOT_FOUND", "Identity not found", 404);
  const existing = await db.query<{ id: string; identity_id: string }>(
    "SELECT id, identity_id FROM v2_linked_accounts WHERE provider = $1 AND provider_subject_hash = $2",
    [provider, subjectHash],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].identity_id !== identityId) {
      throw new IdentityError(
        "ALREADY_LINKED",
        "This account is already linked to another identity",
        409,
      );
    }
    const { rows } = await db.query<{
      id: string;
      identity_id: string;
      provider: string;
      display: string | null;
      created_at: Date;
    }>("SELECT id, identity_id, provider, display, created_at FROM v2_linked_accounts WHERE id = $1", [
      existing.rows[0].id,
    ]);
    return rowToLinkedAccount(rows[0]);
  }
  try {
    const { rows } = await db.query<{
      id: string;
      identity_id: string;
      provider: string;
      display: string | null;
      created_at: Date;
    }>(
      `INSERT INTO v2_linked_accounts (id, identity_id, provider, provider_subject_hash, display, secret_encrypted)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, identity_id, provider, display, created_at`,
      [randomUUID(), identityId, provider, subjectHash, display, opts?.secret ? encryptField(opts.secret) : null],
    );
    await db.query("UPDATE v2_identities SET updated_at = now() WHERE id = $1", [identityId]);
    return rowToLinkedAccount(rows[0]);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      // Lost a race with another link of the same account: re-read.
      const other = await findIdentityByLinkedAccount(provider, subjectHash);
      if (other && other.id !== identityId) {
        throw new IdentityError(
          "ALREADY_LINKED",
          "This account is already linked to another identity",
          409,
        );
      }
      throw new IdentityError("ALREADY_LINKED", "This account is already linked", 409);
    }
    throw error;
  }
}

/**
 * Unlinks a provider account. Refuses to remove the identity's last
 * login method — an identity with no way back in is a locked-out user.
 */
export async function unlinkAccount(
  identityId: string,
  provider: IdentityProvider,
  subjectHash: string,
): Promise<boolean> {
  const db = dbRequired();
  await ensureIdentitySchema();
  const linked = await listLinkedAccounts(identityId);
  // Existence first (F1): unlinking a link that is already gone is a
  // no-op returning false — not a last-method error. The guard below
  // only protects links that actually exist.
  const { rows } = await db.query<{ n: string }>(
    "SELECT 1 AS n FROM v2_linked_accounts WHERE identity_id = $1 AND provider = $2 AND provider_subject_hash = $3 LIMIT 1",
    [identityId, provider, subjectHash],
  );
  if (rows.length === 0) return false;
  if (isLastLoginMethod(linked.length)) {
    throw new IdentityError(
      "LAST_LOGIN_METHOD",
      "Cannot unlink the last login method",
      400,
    );
  }
  const { rowCount } = await db.query(
    "DELETE FROM v2_linked_accounts WHERE identity_id = $1 AND provider = $2 AND provider_subject_hash = $3",
    [identityId, provider, subjectHash],
  );
  if ((rowCount ?? 0) > 0) {
    await db.query("UPDATE v2_identities SET updated_at = now() WHERE id = $1", [identityId]);
    return true;
  }
  return false;
}

/**
 * Slice D — unlinks every account of one provider from an identity.
 * Same last-method guard as unlinkAccount; the caller (account page)
 * names only the provider, never a subject hash.
 */
export async function unlinkProvider(
  identityId: string,
  provider: IdentityProvider,
): Promise<boolean> {
  const db = dbRequired();
  await ensureIdentitySchema();
  const linked = await listLinkedAccounts(identityId);
  if (!linked.some((account) => account.provider === provider)) return false;
  if (isLastLoginMethod(linked.length)) {
    throw new IdentityError(
      "LAST_LOGIN_METHOD",
      "Cannot unlink the last login method",
      400,
    );
  }
  const { rowCount } = await db.query(
    "DELETE FROM v2_linked_accounts WHERE identity_id = $1 AND provider = $2",
    [identityId, provider],
  );
  if ((rowCount ?? 0) > 0) {
    await db.query("UPDATE v2_identities SET updated_at = now() WHERE id = $1", [identityId]);
    return true;
  }
  return false;
}

/**
 * Reconciliation: the linked wallet address for an identity, decrypted
 * from secret_encrypted. Null when no wallet is linked (or no DB).
 * Used so a social/passkey-only sign-in restores the seal instead of
 * starting unsealed. Never logged; only placed in the owner's session.
 */
export async function getLinkedWalletAddress(identityId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  await ensureIdentitySchema();
  const { rows } = await db.query<{ secret_encrypted: string | null }>(
    `SELECT secret_encrypted FROM v2_linked_accounts
     WHERE identity_id = $1 AND provider = 'wallet' ORDER BY created_at ASC LIMIT 1`,
    [identityId],
  );
  const enc = rows[0]?.secret_encrypted;
  if (!enc) return null;
  try {
    return decryptField(enc);
  } catch {
    return null;
  }
}

export async function listLinkedAccounts(identityId: string): Promise<LinkedAccount[]> {
  const db = getDb();
  if (!db) return [];
  await ensureIdentitySchema();
  const { rows } = await db.query<{
    id: string;
    identity_id: string;
    provider: string;
    display: string | null;
    created_at: Date;
  }>(
    "SELECT id, identity_id, provider, display, created_at FROM v2_linked_accounts WHERE identity_id = $1 ORDER BY created_at ASC",
    [identityId],
  );
  return rows.map(rowToLinkedAccount);
}

/**
 * Generates 10 fresh recovery codes, invalidating all old UNUSED ones.
 * Returns the plaintext codes ONCE — the caller must show them to the
 * user now; only SHA-256 hashes are stored, so they can never be read back.
 */
export async function generateRecoveryCodes(identityId: string): Promise<string[]> {
  const db = dbRequired();
  await ensureIdentitySchema();
  const identity = await getIdentityById(identityId);
  if (!identity) throw new IdentityError("IDENTITY_NOT_FOUND", "Identity not found", 404);
  const codes = generateRecoveryCodePlaintexts();
  await db.query("DELETE FROM v2_recovery_codes WHERE identity_id = $1 AND used_at IS NULL", [
    identityId,
  ]);
  for (const code of codes) {
    await db.query(
      "INSERT INTO v2_recovery_codes (id, identity_id, code_hash) VALUES ($1, $2, $3)",
      [randomUUID(), identityId, hashRecoveryCode(code)],
    );
  }
  return codes;
}

/** Single-use: verifies a code and marks it used. Wrong or reused codes fail. */
export async function verifyRecoveryCode(identityId: string, code: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureIdentitySchema();
  const hash = hashRecoveryCode(code);
  const { rows } = await db.query<{ code_hash: string }>(
    "SELECT code_hash FROM v2_recovery_codes WHERE identity_id = $1 AND code_hash = $2 AND used_at IS NULL",
    [identityId, hash],
  );
  if (!rows[0]) return false;
  const { rowCount } = await db.query(
    "UPDATE v2_recovery_codes SET used_at = now() WHERE identity_id = $1 AND code_hash = $2 AND used_at IS NULL",
    [identityId, hash],
  );
  return (rowCount ?? 0) > 0;
}

export async function hasRecoveryCodes(identityId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureIdentitySchema();
  const { rows } = await db.query<{ n: string }>(
    "SELECT COUNT(*) AS n FROM v2_recovery_codes WHERE identity_id = $1 AND used_at IS NULL",
    [identityId],
  );
  return Number(rows[0]?.n ?? 0) > 0;
}

/** Constant-time hash comparison helper (recovery-code path uses a DB lookup; kept for callers). */
export function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// --- Identity wallet-link nonces -------------------------------------------
// One-time nonces for linking a wallet to an already-authenticated
// identity (POST /api/auth/link/wallet). Same 10-minute TTL and
// encrypted-at-rest pattern as the wallet sign-in nonce in
// app/api/auth/nonce/route.ts; the nonce is consumed on use.

export const IDENTITY_NONCE_TTL_MS = 10 * 60_000;

export async function issueIdentityNonce(
  identityId: string,
  address: string,
): Promise<{ nonce: string; nonceId: string }> {
  const db = dbRequired();
  await ensureIdentitySchema();
  const identity = await getIdentityById(identityId);
  if (!identity) throw new IdentityError("IDENTITY_NOT_FOUND", "Identity not found", 404);
  const nonce = randomBytes(16).toString("hex");
  const nonceId = randomUUID();
  await db.query(
    `INSERT INTO v2_identity_nonces (id, identity_id, address, nonce)
     VALUES ($1, $2, $3, $4)`,
    [nonceId, identityId, address.toLowerCase(), encryptField(nonce)],
  );
  return { nonce, nonceId };
}

/**
 * Consumes (deletes) the freshest live nonce for this identity+address
 * and returns its plaintext, or null when none exists / all expired.
 * A consumed nonce can never be replayed.
 */
export async function consumeIdentityNonce(
  identityId: string,
  address: string,
): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  await ensureIdentitySchema();
  const { rows } = await db.query<{ id: string; nonce: string; created_at: Date }>(
    `SELECT id, nonce, created_at FROM v2_identity_nonces
     WHERE identity_id = $1 AND address = $2 ORDER BY created_at DESC LIMIT 1`,
    [identityId, address.toLowerCase()],
  );
  const row = rows[0];
  if (!row) return null;
  await db.query("DELETE FROM v2_identity_nonces WHERE id = $1", [row.id]);
  if (Date.now() - new Date(row.created_at).getTime() > IDENTITY_NONCE_TTL_MS) return null;
  return decryptField(row.nonce);
}
