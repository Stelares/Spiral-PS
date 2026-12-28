import { NextResponse } from "next/server";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";
import { recordZkProofSample, zkProofStats } from "@/lib/zk-proof-metrics";

export const dynamic = "force-dynamic";

/**
 * Anonymous ZK proving-latency telemetry (audit 2026-12-28 §9).
 * POST accepts one beacon per proof: { ms, ok } — duration and
 * success only, no secret, no band, no audience, no wallet. GET
 * returns the aggregates (p50/p95, failure rate). Rate-limited
 * per IP; a bad sample is a 400, never a stored row.
 */
export async function POST(request: Request) {
  const ipRate = await rateLimitInfo(
    clientKey(request, "zk-proof-metrics"),
    RATE_LIMIT_60_PER_MIN,
    RATE_LIMIT_WINDOW_1M_MS,
  );
  if (!ipRate.allowed) return rateLimited(ipRate);
  const body: unknown = await request.json().catch(() => null);
  const record = (body ?? {}) as Record<string, unknown>;
  const ms = record.ms;
  const ok = record.ok;
  if (
    typeof ms !== "number" ||
    !Number.isFinite(ms) ||
    ms < 0 ||
    ms > 600_000 ||
    typeof ok !== "boolean"
  ) {
    return NextResponse.json({ error: "Invalid sample" }, { status: 400 });
  }
  recordZkProofSample(Math.round(ms), ok);
  return NextResponse.json({ recorded: true });
}

export async function GET(request: Request) {
  const ipRate = await rateLimitInfo(
    clientKey(request, "zk-proof-metrics"),
    RATE_LIMIT_60_PER_MIN,
    RATE_LIMIT_WINDOW_1M_MS,
  );
  if (!ipRate.allowed) return rateLimited(ipRate);
  return NextResponse.json(zkProofStats());
}
