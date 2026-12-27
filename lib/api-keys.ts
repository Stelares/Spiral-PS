import { createHmac, hkdfSync, randomBytes } from "node:crypto";
import { ensureSchema, getDb } from "./db";
import { secretCandidates } from "./crypto";
import { hashesEqual } from "./auth-identity";
import { normalizeAddress } from "./address";
import type { PlanId } from "./plans";

/**
 * Platform API keys for communities and platforms integrating the
 * proof-of-humanity check.
 *
 * Format: `spiral_live_<43 base64url chars>` (256 bits of entropy). The
 * full key is shown exactly once, at creation. Only an HMAC-SHA256 hash
 * (peppered with a server secret held in environment variables) is stored,
 * so a database leak does not leak usable keys. Revocation is immediate.
 * Usage is recorded minimally: a counter and last-used timestamp per key.
 */

export const API_KEY_PREFIX = "spiral_live_";
export const MAX_ACTIVE_KEYS = 10;
/** Authenticated limit per key (and per IP); public limit stays lower. */
export const API_KEY_RATE_LIMIT = 600;
export const PUBLIC_RATE_LIMIT = 60;

/**
 * Included keyed API calls & pay-as-you-go overage — DOCUMENTED
 * STRUCTURE ONLY, NOT BILLED, NOT ENFORCED.
 *
 * Nothing in the app meters monthly calls, nothing charges, and
 * nothing blocks a caller that passes its included quota. The rate
 * limits above (60/min public, 600/min with a key) are the only
 * enforcement that exists today. These numbers exist so the overage
 * model is written down once, in one place, before any billing is
 * ever wired — changing them later is a pricing decision for Dev,
 * not a code fix.
 *
 * - Included calls are keyed calls per calendar month (Campaign:
 *   per 30-day campaign window). Free has no included keyed calls
 *   in this model: it uses the public 60 req/min lane, and API keys
 *   are issued by hand for paid plans.
 * - Soft cap: passing the included quota never blocks calls. Usage
 *   past the quota is overage (see apiOverageCalls /
 *   apiOverageCostUsd); a caller is only ever stopped by the
 *   per-minute rate limit, never by the monthly quota.
 * - Overage is billed per started 1,000-call block over the quota,
 *   at API_OVERAGE_RATE_USD_PER_1K — a PLACEHOLDER rate. No charge
 *   is made today; the rate is documented so the model is complete
 *   on paper.
 */
export const API_INCLUDED_CALLS_PER_MONTH: Record<PlanId, number> = {
  free: 0,
  community: 100_000,
  growth: 500_000,
  campaign: 250_000,
  platform: 2_000_000,
};

/** Placeholder overage rate: USD per started 1,000 calls over the included quota. Not billed. */
export const API_OVERAGE_RATE_USD_PER_1K = 0.5;

/**
 * Pure: calls over the included quota (0 when within quota).
 * Negative or fractional usage is treated as 0 / floored — usage
 * can never be negative. Not wired to billing or to any limiter.
 */
export function apiOverageCalls(includedCalls: number, usedCalls: number): number {
  return Math.max(0, Math.floor(usedCalls) - includedCalls);
}

/**
 * Pure: overage cost in USD at the placeholder rate, per started
 * 1,000-call block (1 overage call costs one block, 1,001 cost two).
 * Returns 0 within quota. Not wired to billing — no charge is made.
 */
export function apiOverageCostUsd(
  includedCalls: number,
  usedCalls: number,
  ratePer1k: number = API_OVERAGE_RATE_USD_PER_1K,
): number {
  const over = apiOverageCalls(includedCalls, usedCalls);
  if (over === 0) return 0;
  return Math.ceil(over / 1000) * ratePer1k;
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  /** Visible prefix, e.g. spiral_live_a1b2c3 — never the full key. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  useCount: number;
  revokedAt: string | null;
}

/**
 * Pepper secrets in preference order. The dedicated encryption key is
 * deliberately last: defining SPIRALID_ENCRYPTION_KEY must not change
 * the pepper and strand existing API keys. Verification tries every
 * candidate and re-hashes to the primary on use, so rotating
 * SPIRALID_API_KEY_PEPPER (old value in SPIRALID_API_KEY_PEPPER_PREVIOUS)
 * is also safe. See SECURITY.md.
 */
function pepperSecrets(): string[] {
  // Candidate list lives in secretCandidates("api-key-pepper")
  // (lib/crypto.ts): dedicated pepper, _PREVIOUS, SESSION_SECRET,
  // legacy SPIRAL_ID_SECRET when enabled, SPIRALID_ENCRYPTION_KEY
  // LAST — see the comment there. Verification tries every
  // candidate and re-hashes to the primary on use, so rotating
  // SPIRALID_API_KEY_PEPPER (old value in
  // SPIRALID_API_KEY_PEPPER_PREVIOUS) is also safe. See SECURITY.md.
  const unique = secretCandidates("api-key-pepper");
  if (unique.length === 0) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("A server secret is required for API keys in production");
    }
    return ["dev-fallback-not-for-production"];
  }
  return unique;
}

function pepperFrom(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "spiral-id", "api-key-pepper-v1", 32));
}

function hashWith(secret: string, key: string): string {
  return createHmac("sha256", pepperFrom(secret)).update(key).digest("hex");
}

export function hashApiKey(key: string): string {
  return hashWith(pepperSecrets()[0], key);
}

/** All hashes a presented key could legitimately have been stored under. */
function hashCandidates(key: string): string[] {
  return [...new Set(pepperSecrets().map((secret) => hashWith(secret, key)))];
}

export function generateApiKey(): { key: string; prefix: string; id: string } {
  const secret = randomBytes(32).toString("base64url");
  const key = `${API_KEY_PREFIX}${secret}`;
  return {
    key,
    prefix: key.slice(0, API_KEY_PREFIX.length + 6),
    id: `key_${randomBytes(12).toString("hex")}`,
  };
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  created_at: Date;
  last_used_at: Date | null;
  use_count: string | number;
  revoked_at: Date | null;
}

function rowToInfo(row: ApiKeyRow): ApiKeyInfo {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: new Date(row.created_at).toISOString(),
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    useCount: Number(row.use_count) || 0,
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
  };
}

const COLUMNS = "id, name, prefix, created_at, last_used_at, use_count, revoked_at";

export async function listApiKeys(address: string): Promise<ApiKeyInfo[] | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<ApiKeyRow>(
    `SELECT ${COLUMNS} FROM v2_api_keys WHERE address = $1 ORDER BY created_at DESC`,
    [normalizeAddress(address)],
  );
  return rows.map(rowToInfo);
}

export async function createApiKey(
  address: string,
  name: string,
): Promise<{ info: ApiKeyInfo; key: string } | "limit" | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const active = await db.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM v2_api_keys WHERE address = $1 AND revoked_at IS NULL",
    [normalizeAddress(address)],
  );
  if (Number(active.rows[0]?.count ?? 0) >= MAX_ACTIVE_KEYS) return "limit";
  const { key, prefix, id } = generateApiKey();
  const { rows } = await db.query<ApiKeyRow>(
    `INSERT INTO v2_api_keys (id, address, name, prefix, key_hash)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${COLUMNS}`,
    [id, normalizeAddress(address), name, prefix, hashApiKey(key)],
  );
  return { info: rowToInfo(rows[0]), key };
}

export async function revokeApiKey(address: string, id: string): Promise<boolean | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rowCount } = await db.query(
    `UPDATE v2_api_keys SET revoked_at = now()
     WHERE id = $1 AND address = $2 AND revoked_at IS NULL`,
    [id, normalizeAddress(address)],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Owner/admin revocation: revokes any key by id, regardless of which
 * wallet address owns it. Call only behind the admin gate
 * (lib/admin.ts) — the address-scoped revokeApiKey above is the one
 * for owner self-service.
 */
export async function revokeApiKeyById(id: string): Promise<boolean | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rowCount } = await db.query(
    `UPDATE v2_api_keys SET revoked_at = now()
     WHERE id = $1 AND revoked_at IS NULL`,
    [id],
  );
  return (rowCount ?? 0) > 0;
}

/** Owner/admin listing: every issued key, all owners, newest first. Full keys are never stored or shown. */
export async function listAllApiKeys(): Promise<ApiKeyInfo[] | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<ApiKeyRow>(
    `SELECT ${COLUMNS} FROM v2_api_keys ORDER BY created_at DESC`,
  );
  return rows.map(rowToInfo);
}

/**
 * Authenticates a presented key. Returns the key id when valid and active,
 * null when invalid/revoked/unknown. Records minimal usage on success.
 * The stored hash is compared in constant time.
 */
export async function authenticateApiKey(presented: string): Promise<string | null> {
  if (!presented.startsWith(API_KEY_PREFIX) || presented.length < 32 || presented.length > 200) return null;
  const db = getDb();
  if (!db) return null;
  try {
    await ensureSchema(db);
    const candidates = hashCandidates(presented);
    const { rows } = await db.query<{ id: string; key_hash: string }>(
      "SELECT id, key_hash FROM v2_api_keys WHERE key_hash = ANY($1) AND revoked_at IS NULL LIMIT 1",
      [candidates],
    );
    const row = rows[0];
    if (!row) return null;
    const matched = candidates.find((candidate) => hashesEqual(candidate, row.key_hash));
    if (!matched) return null;
    // Migrate legacy-pepper hashes to the primary pepper on use.
    if (matched !== candidates[0]) {
      await db
        .query("UPDATE v2_api_keys SET key_hash = $2 WHERE id = $1", [row.id, candidates[0]])
        .catch(() => null);
    }
    await db
      .query(
        "UPDATE v2_api_keys SET use_count = use_count + 1, last_used_at = now() WHERE id = $1",
        [row.id],
      )
      .catch(() => null);
    return row.id;
  } catch {
    return null;
  }
}

/** Extracts a presented API key from Authorization: Bearer or x-api-key. */
export function presentedApiKey(request: Request): string | null {
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const header = request.headers.get("x-api-key")?.trim();
  return bearer || header || null;
}
