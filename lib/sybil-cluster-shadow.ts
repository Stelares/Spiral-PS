import type { Pool } from "pg";
import { isAddress } from "./address";
import { createAlchemyHistoryProvider } from "./history/alchemy";
import {
  fetchHistoryFeatures,
  type DerivedHistoryFeatures,
  type HistoryProvider,
} from "./history-provider";
import {
  detectFundingClusters,
  type SybilClusterReport,
} from "./sybil-cluster";
import { trustShadowEnabled } from "./trust-shadow";

/**
 * Funding-cluster detection, LIVE but SHADOW-ONLY.
 *
 * The pure detector lives in lib/sybil-cluster.ts; this module is
 * the batch that feeds it real data and the only place that data
 * is read for clustering. It NEVER decides anything: no seal, no
 * score, no eligibility, no API response and no Discord role reads
 * its output. The report is logged (aggregate line, hashes only)
 * and returned to the caller — a human reviewing flags, or the
 * manual runner scripts/run-funding-cluster-shadow.ts.
 *
 * THE DATA GAP (checked 2026-12-28, not assumed):
 * `v2_trust_shadow` stores NO wallet address and NO funder —
 * aggregate numbers only (lib/db.ts: source/method/scores/labels,
 * nothing joinable to a person). Clusters therefore CANNOT be
 * rebuilt from shadow rows. The batch instead samples wallet
 * addresses from `v2_users` (bounded, most recently updated
 * first) and fetches each wallet's history through the Alchemy
 * history provider — one fetch per wallet, each returning ONLY
 * derived features (`firstFunderHash`, counts, gas stats), never
 * a raw transfer list. Raw addresses never leave this module
 * except as the 12-hex hashes the detector itself produces.
 *
 * WHY THIS IS NOT WIRED INTO ANY LIVE ROUTE: no live flow has a
 * batch of wallets — a verification sees exactly one wallet, and
 * fetching history for N other wallets inside it would add
 * seconds of indexer latency to a user's verification for a
 * signal that decides nothing. The batch runs out of band, on
 * demand (the script above), and its output is a flag for human
 * review. If a future live flow ever needs a per-wallet cluster
 * flag, the wiring point is the `cluster` input of
 * `computeExperimentalSignals` (lib/trust-engine.ts) fed by a
 * cached batch report — NOT a fresh fetch per verification — and
 * it stays shadow-only until Dev approves otherwise.
 *
 * Kill switch: the same SPIRALID_TRUST_SHADOW=0 flag as the
 * trust shadow. Off means no sample, no fetch, no log line.
 */

/** Default wallets sampled per batch run. */
export const FUNDING_CLUSTER_SHADOW_DEFAULT_SAMPLE = 25;
/** Hard cap: a batch never fetches history for more wallets than this. */
export const FUNDING_CLUSTER_SHADOW_MAX_SAMPLE = 100;
/** Per-wallet history budget; a slow wallet degrades to unknown, never blocks the batch. */
export const FUNDING_CLUSTER_SHADOW_WALLET_BUDGET_MS = 8_000;
/** How many history fetches run at once (bounds indexer load). */
const FETCH_CONCURRENCY = 5;

/**
 * Pure: cluster wallets from already-derived history features.
 * The batch input — one row per wallet, wallet id + pre-hashed
 * first funder (null when the wallet's history showed no incoming
 * transfer). Reuses detectFundingClusters, so the grouping,
 * min-size and risk rules are exactly the tested ones.
 */
export function clusterWalletsFromHistory(
  features: Array<{ walletId: string; firstFunderHash: string | null }>,
  opts: { minClusterSize?: number } = {},
): SybilClusterReport {
  return detectFundingClusters(
    features.map((f) => ({ walletId: f.walletId, firstFunderHash: f.firstFunderHash })),
    opts,
  );
}

export interface FundingClusterShadowResult {
  report: SybilClusterReport;
  /** Wallets sampled (addresses read). */
  sampled: number;
  /** Wallets whose history was actually read. */
  withHistory: number;
  /** Wallets with an observed first funder (clusterable). */
  withFunder: number;
}

async function fetchOne(
  provider: HistoryProvider,
  address: string,
  budgetMs: number,
): Promise<DerivedHistoryFeatures | null> {
  try {
    return await Promise.race([
      fetchHistoryFeatures(provider, address),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs)),
    ]);
  } catch {
    return null;
  }
}

/**
 * Shadow-only batch run. Samples a bounded set of wallet
 * addresses (caller-supplied, or the most recently updated rows
 * of `v2_users`), fetches each wallet's history features, and
 * returns the cluster report. Never throws: every failure mode
 * (shadow off, no DB and no supplied sample, provider
 * unavailable, a wallet timing out) degrades to null or to a
 * report that says what it could not see — never to a flag.
 * Writes NOTHING to the database and changes no response.
 */
export async function runFundingClusterShadowSample(
  db: Pool | null,
  opts: {
    /** Wallets to sample (default 25, hard-capped at 100). */
    sampleSize?: number;
    /** Caller-supplied sample (skips the v2_users read). */
    addresses?: string[];
    /** History provider override (tests inject a fixture). */
    historyProvider?: HistoryProvider;
    /** Per-wallet history budget in ms. */
    walletBudgetMs?: number;
    /** Minimum cluster size (default: configured flag minimum). */
    minClusterSize?: number;
  } = {},
): Promise<FundingClusterShadowResult | null> {
  try {
    if (!trustShadowEnabled()) return null;
    const sampleSize = Math.min(
      Math.max(1, opts.sampleSize ?? FUNDING_CLUSTER_SHADOW_DEFAULT_SAMPLE),
      FUNDING_CLUSTER_SHADOW_MAX_SAMPLE,
    );
    let addresses = (opts.addresses ?? [])
      .filter((a) => isAddress(a))
      .map((a) => a.trim().toLowerCase())
      .slice(0, sampleSize);
    if (addresses.length === 0) {
      if (!db) return null;
      const { rows } = await db.query<{ address: string }>(
        "SELECT address FROM v2_users ORDER BY updated_at DESC LIMIT $1",
        [sampleSize],
      );
      addresses = rows.map((r) => r.address.toLowerCase()).filter((a) => isAddress(a));
    }
    if (addresses.length === 0) return null;
    const provider = opts.historyProvider ?? createAlchemyHistoryProvider();
    if (!provider.available()) {
      console.info(
        `[sybil-cluster-shadow] provider unavailable (${provider.unavailableReason()}) — no history read, no clusters`,
      );
      return {
        report: clusterWalletsFromHistory(
          addresses.map((walletId) => ({ walletId, firstFunderHash: null })),
          opts,
        ),
        sampled: addresses.length,
        withHistory: 0,
        withFunder: 0,
      };
    }
    const budgetMs = opts.walletBudgetMs ?? FUNDING_CLUSTER_SHADOW_WALLET_BUDGET_MS;
    // Features carry no address (privacy: only the hash leaves
    // the provider layer), so each fetch result is paired with
    // its wallet here, by fetch order — never by guessing.
    const paired: Array<{ walletId: string; features: DerivedHistoryFeatures }> = [];
    for (let i = 0; i < addresses.length; i += FETCH_CONCURRENCY) {
      const chunkAddresses = addresses.slice(i, i + FETCH_CONCURRENCY);
      const chunk = await Promise.all(
        chunkAddresses.map((a) => fetchOne(provider, a, budgetMs)),
      );
      chunk.forEach((f, j) => {
        if (f !== null) paired.push({ walletId: chunkAddresses[j], features: f });
      });
    }
    const withHistory = paired.filter((p) => p.features.available).length;
    const withFunder = paired.filter((p) => p.features.firstFunderHash !== null).length;
    const report = clusterWalletsFromHistory(
      paired.map((p) => ({ walletId: p.walletId, firstFunderHash: p.features.firstFunderHash })),
      opts,
    );
    // ONE aggregate log line: counts and cluster sizes/risks
    // only — never an address, never a raw funder. The per-cluster
    // reason already carries the CEX hot-wallet caveat.
    console.info(
      `[sybil-cluster-shadow] sampled=${addresses.length} withHistory=${withHistory} ` +
        `withFunder=${withFunder} clusters=${report.clusters.length} ` +
        `flagged=${report.flaggedWalletCount} — flags only, no penalty`,
    );
    return { report, sampled: addresses.length, withHistory, withFunder };
  } catch (error) {
    console.warn(
      "[sybil-cluster-shadow] batch failed (non-fatal)",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}
