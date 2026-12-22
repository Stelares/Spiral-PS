/**
 * Spiral Trust Engine V2 — shadow calibration report (2026-12-21).
 *
 * Reads the aggregate-only shadow table (`v2_trust_shadow`) where
 * DATABASE_URL points and prints the readiness report for the
 * activation conversation: enough real rows to measure false
 * positives/negatives, or not.
 *
 * Read-only: one metrics query, no writes, no decisions. It never
 * changes a seal, a score or a flag — READY in the report means
 * "there is enough data to measure", never "V2 may decide".
 *
 * Run where DATABASE_URL exists (never in this sandbox — there is
 * no DATABASE_URL here, and the report must say so instead of
 * inventing production numbers):
 *
 *   DATABASE_URL=postgres://... bun scripts/report-trust-shadow.ts
 *
 * Exit codes: 0 = report printed (verdict is in the text),
 * 1 = the report could not be produced (no DATABASE_URL, or the
 *     shadow table could not be read).
 */
import { getDb } from "../lib/db";
import { formatTrustShadowReport, trustShadowMetrics } from "../lib/trust-shadow";

const db = getDb();
if (!db) {
  console.error(
    "report-trust-shadow: no DATABASE_URL — the shadow table lives in production Postgres, " +
      "and this environment has no database configured. Set DATABASE_URL and re-run.",
  );
  process.exit(1);
}

try {
  const metrics = await trustShadowMetrics(db);
  if (!metrics) {
    console.error(
      "report-trust-shadow: the shadow table could not be read (no rows or DB unreachable). " +
        "Check DATABASE_URL and that the schema migration ran.",
    );
    process.exit(1);
  }
  console.log(formatTrustShadowReport(metrics));
} finally {
  await db.end().catch(() => undefined);
}
