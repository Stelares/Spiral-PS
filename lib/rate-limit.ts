import { getDb } from "./db";
import { sha256Hex } from "./crypto";

/**
 * Shared rate limiting across serverless instances.
 *
 * Store order: Upstash Redis REST (already provisioned for this project
 * via UPSTASH_REDIS_REST_* / KV_REST_API_* env vars) -> Postgres
 * (additive v2_rate_limits table) -> per-instance memory as last resort.
 * A failing store is skipped for 60s so an outage adds no latency to
 * every request, and limits still apply via the next store.
 *
 * Bucket keys are SHA-256 hashed before storage: IPs and wallet
 * addresses never sit in the rate-limit store in plaintext.
 */

export interface RateLimitInfo {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

/**
 * Named rate-limit constants (DUP-R2). The per-minute literals
 * `20, 60_000` / `10, 60_000` / `120, 60_000` used to be copied
 * into every route; the numbers below ARE those literals, named so
 * a limit change is one edit and a route's budget is readable.
 * Values are preserved exactly — changing a number here changes
 * that route's live budget, so do it deliberately.
 */
export const RATE_LIMIT_WINDOW_1M_MS = 60_000;
export const RATE_LIMIT_WINDOW_1H_MS = 60 * 60_000;
export const RATE_LIMIT_WINDOW_1D_MS = 24 * 60 * 60_000;
/** Requests per minute. */
export const RATE_LIMIT_5_PER_MIN = 5;
export const RATE_LIMIT_10_PER_MIN = 10;
export const RATE_LIMIT_20_PER_MIN = 20;
export const RATE_LIMIT_30_PER_MIN = 30;
export const RATE_LIMIT_60_PER_MIN = 60;
export const RATE_LIMIT_120_PER_MIN = 120;
export const RATE_LIMIT_300_PER_MIN = 300;

function bucketId(key: string, windowStart: number): string {
  return sha256Hex(`${key}:${windowStart}`);
}

// --- per-instance memory (last resort) ------------------------------------
const buckets = new Map<string, { count: number; resetAt: number }>();

function memoryLimit(id: string, limit: number, resetAt: number): RateLimitInfo {
  const now = Date.now();
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  let bucket = buckets.get(id);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt };
    buckets.set(id, bucket);
  }
  bucket.count += 1;
  return info(bucket.count, limit, resetAt);
}

function info(count: number, limit: number, resetAt: number): RateLimitInfo {
  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    resetAt,
  };
}

// --- Redis (Upstash REST) --------------------------------------------------
function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ""), token };
}

let redisDownUntil = 0;

async function redisLimit(
  id: string,
  limit: number,
  resetAt: number,
  windowMs: number,
): Promise<RateLimitInfo | null> {
  const config = redisConfig();
  if (!config || Date.now() < redisDownUntil) return null;
  try {
    const ttlSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    const response = await fetch(`${config.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", `spiral:rl:${id}`],
        ["EXPIRE", `spiral:rl:${id}`, ttlSeconds, "NX"],
      ]),
      signal: AbortSignal.timeout(700),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`redis ${response.status}`);
    const results = (await response.json()) as Array<{ result?: unknown; error?: string }>;
    const count = Number(results[0]?.result);
    if (!Number.isFinite(count) || results[0]?.error) throw new Error("redis bad reply");
    return info(count, limit, resetAt);
  } catch {
    redisDownUntil = Date.now() + 60_000;
    return null;
  }
}

// --- Postgres ---------------------------------------------------------------
let pgDownUntil = 0;
let pgTableReady: Promise<void> | null = null;

async function postgresLimit(
  id: string,
  limit: number,
  windowStart: number,
  resetAt: number,
): Promise<RateLimitInfo | null> {
  const db = getDb();
  if (!db || Date.now() < pgDownUntil) return null;
  try {
    pgTableReady ??= db
      .query(
        `CREATE TABLE IF NOT EXISTS v2_rate_limits (
           bucket_hash TEXT PRIMARY KEY,
           window_start TIMESTAMPTZ NOT NULL,
           count INTEGER NOT NULL DEFAULT 0,
           expires_at TIMESTAMPTZ NOT NULL
         )`,
      )
      .then(() => undefined);
    await pgTableReady;
    const { rows } = await db.query<{ count: number }>(
      `INSERT INTO v2_rate_limits (bucket_hash, window_start, count, expires_at)
       VALUES ($1, to_timestamp($2 / 1000.0), 1, to_timestamp($3 / 1000.0))
       ON CONFLICT (bucket_hash) DO UPDATE SET
         count = CASE WHEN v2_rate_limits.window_start < EXCLUDED.window_start
                      THEN 1 ELSE v2_rate_limits.count + 1 END,
         window_start = GREATEST(v2_rate_limits.window_start, EXCLUDED.window_start),
         expires_at = GREATEST(v2_rate_limits.expires_at, EXCLUDED.expires_at)
       RETURNING count`,
      [id, windowStart, resetAt],
    );
    // Opportunistic cleanup of expired buckets (bounded, rare).
    if (Math.random() < 0.01) {
      void db
        .query("DELETE FROM v2_rate_limits WHERE expires_at < now() - interval '1 hour'")
        .catch(() => null);
    }
    return info(Number(rows[0]?.count ?? 1), limit, resetAt);
  } catch {
    pgTableReady = null;
    pgDownUntil = Date.now() + 60_000;
    return null;
  }
}

/** Fixed-window rate limit, shared across instances when a store is up. */
export async function rateLimitInfo(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitInfo> {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const resetAt = windowStart + windowMs;
  const id = bucketId(key, windowStart);
  return (
    (await redisLimit(id, limit, resetAt, windowMs)) ??
    (await postgresLimit(id, limit, windowStart, resetAt)) ??
    memoryLimit(id, limit, resetAt)
  );
}

export async function rateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  return (await rateLimitInfo(key, limit, windowMs)).allowed;
}

/** Which shared store is configured (for /api/health; no secrets). */
export function rateLimitStore(): "redis" | "postgres" | "memory" {
  if (redisConfig()) return "redis";
  if (getDb()) return "postgres";
  return "memory";
}

/** Lightweight liveness probe of the configured shared store. */
export async function rateLimitStoreHealthy(): Promise<boolean> {
  const config = redisConfig();
  if (config) {
    try {
      const response = await fetch(`${config.url}/ping`, {
        headers: { Authorization: `Bearer ${config.token}` },
        signal: AbortSignal.timeout(700),
        cache: "no-store",
      });
      return response.ok;
    } catch {
      return false;
    }
  }
  const db = getDb();
  if (db) {
    try {
      await db.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }
  return true; // memory store is always "up" (single instance)
}
