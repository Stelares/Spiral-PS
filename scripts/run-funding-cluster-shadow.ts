/**
 * Funding-cluster shadow batch — manual runner (2026-12-28).
 *
 * Samples a bounded set of recent wallets from `v2_users`,
 * fetches each wallet's history features through the Alchemy
 * provider, and prints the funding-cluster report (hashes only).
 *
 * SHADOW ONLY: read-only (one SELECT on v2_users + indexer
 * reads), no writes, no decisions — the output is a flag for
 * human review, never a penalty. A shared funder is NOT proof of
 * Sybil: a centralised-exchange hot wallet funds unrelated users
 * the same way, which is why clusters are flagged, not punished.
 *
 * Needs DATABASE_URL (for the sample) and
 * SPIRALID_ALCHEMY_API_KEY (for the history reads). Without the
 * key the provider reports unavailable and the run prints a
 * no-history report instead of failing. Set
 * SPIRALID_TRUST_SHADOW=0 to disable the run entirely.
 *
 * Run: bun scripts/run-funding-cluster-shadow.ts [sampleSize]
 * Exit codes: 0 = report printed, 1 = no run was possible
 * (no DATABASE_URL, shadow off, or no wallets to sample).
 */
import { getDb } from "../lib/db";
import {
  FUNDING_CLUSTER_SHADOW_DEFAULT_SAMPLE,
  runFundingClusterShadowSample,
} from "../lib/sybil-cluster-shadow";

const sampleSize = Number(process.argv[2] ?? FUNDING_CLUSTER_SHADOW_DEFAULT_SAMPLE);
const db = getDb();
if (!db) {
  console.error(
    "run-funding-cluster-shadow: no DATABASE_URL — the wallet sample lives in production Postgres. Set DATABASE_URL and re-run.",
  );
  process.exit(1);
}

const result = await runFundingClusterShadowSample(db, {
  sampleSize: Number.isFinite(sampleSize) && sampleSize > 0 ? sampleSize : undefined,
});
if (!result) {
  console.error(
    "run-funding-cluster-shadow: no run — shadow is off (SPIRALID_TRUST_SHADOW=0), no wallets to sample, or the batch failed. Nothing was decided; nothing was written.",
  );
  process.exit(1);
}

const { report, sampled, withHistory, withFunder } = result;
console.log("Spiral ID — funding-cluster shadow batch (SHADOW ONLY, flags only, no penalty)");
console.log(`sampled: ${sampled} wallets | history read: ${withHistory} | with an observed first funder: ${withFunder}`);
console.log(report.summary);
for (const c of report.clusters) {
  console.log(`- ${c.size} wallets, risk ${c.risk}, funder hash ${c.fundingSourceHash} (${c.fundingSourceKind})`);
  console.log(`  ${c.reason}`);
}
if (report.clusters.length === 0) {
  console.log("No clusters — either no shared funder reached the minimum size, or too few wallets had an observed funder.");
}
console.log(
  "Reminder: a shared funder is NOT proof of Sybil (a CEX hot wallet funds unrelated users the same way). Do not act on a cluster without human review.",
);
