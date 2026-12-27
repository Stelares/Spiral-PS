import { ensureSchema, getDb } from "@/lib/db";
import { rateLimitStore, rateLimitStoreHealthy } from "@/lib/rate-limit";
import { rpcHealthy } from "@/lib/score";

/**
 * Shared health probe — the single implementation behind both
 * GET /api/health and the server-rendered /status page, so the
 * status a visitor sees without JS is the same check the uptime
 * monitor calls. Never throws: every dependency is caught and
 * reported as "down" with its latency.
 *
 * Audit 2026-12-26 (§7.5): /status was client-side only — a
 * no-JS visitor (or a crawler) saw "Checking…" instead of the
 * real state. The page now runs this on the server for first
 * paint; StatusClient keeps the 30-second live refresh.
 */

export interface HealthCheckResult {
  status: "healthy" | "degraded";
  timestamp: string;
  services: { database: "up" | "down"; rpc: "up" | "down"; rateLimit: "up" | "down" };
  checks: {
    database: { status: "up" | "down"; latencyMs: number | null };
    rpc: { status: "up" | "down"; latencyMs: number | null };
    rateLimit: { status: "up" | "down"; store: string; latencyMs: number | null };
  };
  /** Raw latencies for the health-history sampler (lib/health-samples). */
  databaseMs: number | null;
  rpcMs: number | null;
  rateLimitMs: number | null;
  responseTime: string;
}

export async function runHealthCheck(): Promise<HealthCheckResult> {
  const started = Date.now();

  let database: "up" | "down" = "down";
  let databaseMs: number | null = null;
  const db = getDb();
  if (db) {
    const t0 = Date.now();
    try {
      await ensureSchema(db);
      await db.query("SELECT 1");
      database = "up";
    } catch {
      database = "down";
    }
    databaseMs = Date.now() - t0;
  }

  const rpcStarted = Date.now();
  const rpc = (await rpcHealthy().catch(() => false)) ? "up" : "down";
  const rpcMs = Date.now() - rpcStarted;

  const store = rateLimitStore();
  const storeStarted = Date.now();
  const storeUp = await rateLimitStoreHealthy().catch(() => false);
  const rateLimit = storeUp ? "up" : "down";
  const rateLimitMs = Date.now() - storeStarted;

  const healthy = database === "up" && rpc === "up" && rateLimit === "up";
  return {
    status: healthy ? "healthy" : "degraded",
    timestamp: new Date().toISOString(),
    services: { database, rpc, rateLimit },
    checks: {
      database: { status: database, latencyMs: databaseMs },
      rpc: { status: rpc, latencyMs: rpcMs },
      rateLimit: { status: rateLimit, store, latencyMs: rateLimitMs },
    },
    databaseMs,
    rpcMs,
    rateLimitMs,
    responseTime: `${Date.now() - started}ms`,
  };
}
