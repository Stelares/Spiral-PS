import { NextResponse } from "next/server";
import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";
import { rateLimitStore, rateLimitStoreHealthy } from "@/lib/rate-limit";
import { rpcHealthy } from "@/lib/score";

export const dynamic = "force-dynamic";

/**
 * Liveness/readiness probe. Reports each dependency separately with
 * latency so monitoring can alert on the failing piece. No secrets,
 * no configuration values — only up/down and timings.
 *
 * Stage 2: per-IP bound — every call runs a DB query, an RPC health
 * check and a store ping, so an unlimited probe is a cheap way to
 * load the database. The uptime monitor calls once per 30 minutes;
 * 60/min is far above any legitimate prober.
 */
export async function GET(request: Request) {
  const ipRate = await rateLimitInfo(clientKey(request, "health"), RATE_LIMIT_60_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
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
  return NextResponse.json(
    {
      status: healthy ? "healthy" : "degraded",
      timestamp: new Date().toISOString(),
      services: { database, rpc, rateLimit },
      checks: {
        database: { status: database, latencyMs: databaseMs },
        rpc: { status: rpc, latencyMs: rpcMs },
        rateLimit: { status: rateLimit, store, latencyMs: rateLimitMs },
      },
      version: "1.0.0",
      environment: process.env.NODE_ENV ?? "development",
      responseTime: `${Date.now() - started}ms`,
    },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
