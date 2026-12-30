import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { publicHealthView, runHealthCheck } from "@/lib/health-check";
import { recordHealthSample } from "@/lib/health-samples";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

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
 *
 * The probe itself is lib/health-check.ts runHealthCheck (shared
 * with the server-rendered /status page). Each probe also leaves a
 * health-history sample behind — at most one write per 5 minutes,
 * best-effort: a sampling failure is logged, never a failed health
 * response (see lib/health-samples.ts).
 */
export async function GET(request: Request) {
  const ipRate = await rateLimitInfo(clientKey(request, "health"), RATE_LIMIT_60_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);

  const result = await runHealthCheck();

  // Health history, best-effort: never blocks or fails the probe.
  const db = getDb();
  if (db) {
    await recordHealthSample(db, {
      status: result.status,
      databaseMs: result.databaseMs,
      rpcMs: result.rpcMs,
      rateLimitMs: result.rateLimitMs,
    });
  }

  return NextResponse.json(
    // P2-10 — the public body is the trimmed view (status +
    // timestamp + per-service up/down and latency). The detailed
    // checks (store, chains, webhooks, history) stay server-side
    // and are NOT in this body; see publicHealthView. The
    // health-history sampler below still records the full raw
    // latencies — that write is internal, not this response.
    publicHealthView(result),
    { status: result.status === "healthy" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
