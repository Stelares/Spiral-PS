import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { ensureSchema, getDb } from "./db";
import { legacySecretsEnabled } from "./crypto";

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
  // P1-5: SPIRAL_ID_SECRET stays ONLY as a verify candidate for API
  // keys hashed pre-rebuild; new keys are hashed with the dedicated
  // pepper. Gated by SPIRALID_LEGACY_SECRETS, removed entirely on
  // 2027-06-18 (see lib/crypto.ts LEGACY_SECRET_REMOVAL_DATE).
  // Safe to drop once the env var itself is deleted in Vercel.
  const secrets = [
    process.env.SPIRALID_API_KEY_PEPPER,
    process.env.SPIRALID_API_KEY_PEPPER_PREVIOUS,
    process.env.SESSION_SECRET,
    ...(legacySecretsEnabled() ? [process.env.SPIRAL_ID_SECRET] : []),
    process.env.SPIRALID_ENCRYPTION_KEY,
  ].filter((value): value is string => Boolean(value));
  const unique = [...new Set(secrets)];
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
    [address.toLowerCase()],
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
    [address.toLowerCase()],
  );
  if (Number(active.rows[0]?.count ?? 0) >= MAX_ACTIVE_KEYS) return "limit";
  const { key, prefix, id } = generateApiKey();
  const { rows } = await db.query<ApiKeyRow>(
    `INSERT INTO v2_api_keys (id, address, name, prefix, key_hash)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${COLUMNS}`,
    [id, address.toLowerCase(), name, prefix, hashApiKey(key)],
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
    [id, address.toLowerCase()],
  );
  return (rowCount ?? 0) > 0;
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
    const matched = candidates.find((candidate) => {
      const a = Buffer.from(candidate, "hex");
      const b = Buffer.from(row.key_hash, "hex");
      return a.length === b.length && timingSafeEqual(a, b);
    });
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
