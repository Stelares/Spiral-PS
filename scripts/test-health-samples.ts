#!/usr/bin/env bun
/**
 * Health-history tests (audit 2026-12-26 §7.5 fix).
 *
 * Pure logic + stubbed pool: getHealthHistory / recordHealthSample
 * take a Pool, so the tests pass a minimal { query } stub instead of
 * a real database. Nothing here touches production.
 *
 * Covered:
 * - uptime % over the sampled window (healthy / total, one decimal)
 * - incident grouping: runs of consecutive degraded samples, with
 *   an open incident (endedAt null) when the newest sample is degraded
 * - empty history is a real result (null uptime, no incidents), not an error
 * - no database / failing query → null, never a throw
 * - the 5-minute sampling guard lives in the SQL (single atomic
 *   INSERT ... WHERE NOT EXISTS on the latest row's timestamp) and a
 *   failing write returns false instead of throwing
 *
 * Run: bun scripts/test-health-samples.ts
 */
import { getHealthHistory, recordHealthSample } from "../lib/health-samples";
import type { Pool } from "pg";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  if (ok) {
    passed++;
    console.log(`  ok  ${name}${extra}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra}`);
  }
}

function stubPool(rows: { sampled_at: string; status: string }[]) {
  return {
    query: async () => ({ rows }),
  } as unknown as Pool;
}

const t = (iso: string) => iso;

// 1. Empty history: no samples yet (sampling just started).
{
  const history = await getHealthHistory(stubPool([]));
  check("empty history → 0 samples", history?.samples === 0);
  check("empty history → null uptime (not invented)", history?.uptimePercent === null);
  check("empty history → no incidents", history?.incidents.length === 0);
}

// 2. All healthy.
{
  const history = await getHealthHistory(
    stubPool([
      { sampled_at: t("2026-12-26T00:00:00.000Z"), status: "healthy" },
      { sampled_at: t("2026-12-26T00:05:00.000Z"), status: "healthy" },
    ]),
  );
  check("all healthy → 100% uptime", history?.uptimePercent === 100);
  check("all healthy → no incidents", history?.incidents.length === 0);
}

// 3. Mixed: healthy, degraded x2, healthy, degraded (newest) → 40%.
{
  const history = await getHealthHistory(
    stubPool([
      { sampled_at: t("2026-12-26T00:00:00.000Z"), status: "healthy" },
      { sampled_at: t("2026-12-26T00:05:00.000Z"), status: "degraded" },
      { sampled_at: t("2026-12-26T00:10:00.000Z"), status: "degraded" },
      { sampled_at: t("2026-12-26T00:15:00.000Z"), status: "healthy" },
      { sampled_at: t("2026-12-26T00:20:00.000Z"), status: "degraded" },
    ]),
  );
  check("mixed → 40% uptime", history?.uptimePercent === 40, ` (got ${history?.uptimePercent})`);
  check("mixed → 2 incidents", history?.incidents.length === 2);
  const [first, second] = history?.incidents ?? [];
  check(
    "closed incident keeps its end time",
    first?.startedAt === t("2026-12-26T00:05:00.000Z") &&
      first?.endedAt === t("2026-12-26T00:10:00.000Z") &&
      first?.samples === 2,
  );
  check(
    "open incident (newest sample degraded) has endedAt null",
    second?.startedAt === t("2026-12-26T00:20:00.000Z") &&
      second?.endedAt === null &&
      second?.samples === 1,
  );
}

// 4. No database / failing query → null, never a throw.
{
  check("null db → null history", (await getHealthHistory(null)) === null);
  const failing = { query: async () => { throw new Error("boom"); } } as unknown as Pool;
  check("failing query → null history", (await getHealthHistory(failing)) === null);
}

// 5. Sampling guard: the write is a single atomic INSERT whose
// WHERE NOT EXISTS checks the latest row's timestamp (5 minutes).
// A write the guard skips reports rowCount 0; a failing write
// returns false instead of throwing.
{
  let lastSql = "";
  const guardPool = {
    query: async (sql: string) => {
      lastSql = sql;
      return { rowCount: 1 };
    },
  } as unknown as Pool;
  check(
    "sample write returns true when a row lands",
    (await recordHealthSample(guardPool, { status: "healthy", databaseMs: 45, rpcMs: 2, rateLimitMs: 3 })) === true,
  );
  check("guard SQL checks the latest sample timestamp", /WHERE NOT EXISTS/.test(lastSql) && /5 minutes/.test(lastSql));
  const skippedPool = { query: async () => ({ rowCount: 0 }) } as unknown as Pool;
  check(
    "guarded-out write returns false (no row, no error)",
    (await recordHealthSample(skippedPool, { status: "healthy", databaseMs: 1, rpcMs: 1, rateLimitMs: 1 })) === false,
  );
  const throwingPool = { query: async () => { throw new Error("boom"); } } as unknown as Pool;
  check(
    "failing sample write returns false, never throws",
    (await recordHealthSample(throwingPool, { status: "degraded", databaseMs: null, rpcMs: null, rateLimitMs: null })) === false,
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
