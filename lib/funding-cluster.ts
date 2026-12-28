import type { Pool } from "pg";
import { createAlchemyHistoryProvider } from "./history/alchemy";
import { fetchHistoryFeatures } from "./history-provider";
import {
  SYBIL_CLUSTER_HIGH_SIZE,
  SYBIL_CLUSTER_MEDIUM_SIZE,
  SYBIL_CLUSTER_MIN_SIZE,
  detectFundingClusters,
  hashIdentifier,
  type ClusterRisk,
  type ClusterWalletInput,
} from "./sybil-cluster";
import { normalizeAddress } from "./address";

/**
 * Live funding-cluster observation for one wallet.
 *
 * lib/sybil-cluster.ts is the pure detector. This module is the
 * wiring: read history when Alchemy is configured, persist ONLY the
 * first-funder hash (never a raw address), cluster against other
 * wallets that share that hash, and return a transparent risk
 * signal plus a conservative score adjustment.
 *
 * Honest limits (same as the detector):
 *  - A shared funder is NOT proof of Sybil. Exchange hot wallets
 *    fund unrelated users the same way. Pairs are never flagged.
 *  - Low-risk clusters (size 3–4) are shown and apply no penalty.
 *  - Medium (5–9) subtracts 4 points; high (10+) subtracts 8.
 *  - Unknown funding (no Alchemy key, history unread, no incoming
 *    transfer) abstains: no flag, no adjustment.
 *  - The stored V1 activity score is unchanged. The adjustment is
 *    reported separately so the dashboard can show both numbers.
 */

export const CLUSTER_ADJUSTMENT_MEDIUM = 4;
export const CLUSTER_ADJUSTMENT_HIGH = 8;

export interface FundingClusterSignal {
  /** True when history was read (or a stored hash already existed). */
  known: boolean;
  firstFunderHash: string | null;
  clusterSize: number;
  risk: ClusterRisk | null;
  flagged: boolean;
  /** Points subtracted from the activity score for the cluster-aware view. */
  adjustmentPoints: number;
  /** Activity score after the adjustment, 0–1. */
  adjustedScore: number;
  reason: string;
}

export function adjustmentForClusterSize(size: number): number {
  if (size >= SYBIL_CLUSTER_HIGH_SIZE) return CLUSTER_ADJUSTMENT_HIGH;
  if (size >= SYBIL_CLUSTER_MEDIUM_SIZE) return CLUSTER_ADJUSTMENT_MEDIUM;
  return 0;
}

export function applyClusterAdjustment(activityScore: number, size: number): {
  adjustmentPoints: number;
  adjustedScore: number;
} {
  const adjustmentPoints = adjustmentForClusterSize(size);
  const pct = Math.max(0, Math.round(activityScore * 100) - adjustmentPoints);
  return { adjustmentPoints, adjustedScore: pct / 100 };
}

export function unknownFundingSignal(activityScore: number, reason: string): FundingClusterSignal {
  return {
    known: false,
    firstFunderHash: null,
    clusterSize: 0,
    risk: null,
    flagged: false,
    adjustmentPoints: 0,
    adjustedScore: activityScore,
    reason,
  };
}

/**
 * Pure: given this wallet's funder hash and the other wallets that
 * share it, return the cluster signal. `peers` includes this wallet.
 */
export function clusterSignalFromPeers(
  walletId: string,
  firstFunderHash: string | null,
  peers: ClusterWalletInput[],
  activityScore: number,
): FundingClusterSignal {
  if (!firstFunderHash) {
    return unknownFundingSignal(activityScore, "no funding source observed for this wallet");
  }
  const report = detectFundingClusters(peers);
  const memberHash = hashIdentifier(walletId);
  const cluster =
    memberHash === null
      ? null
      : (report.clusters.find((c) => c.membersHashed.includes(memberHash)) ?? null);
  if (!cluster) {
    return {
      known: true,
      firstFunderHash,
      clusterSize: peers.length,
      risk: null,
      flagged: false,
      adjustmentPoints: 0,
      adjustedScore: activityScore,
      reason:
        peers.length < SYBIL_CLUSTER_MIN_SIZE
          ? `funding source observed; ${peers.length} wallet(s) share it — below the cluster flag size of ${SYBIL_CLUSTER_MIN_SIZE}`
          : "funding source observed; this wallet is not in a flagged cluster",
    };
  }
  const { adjustmentPoints, adjustedScore } = applyClusterAdjustment(activityScore, cluster.size);
  return {
    known: true,
    firstFunderHash,
    clusterSize: cluster.size,
    risk: cluster.risk,
    flagged: true,
    adjustmentPoints,
    adjustedScore,
    reason: cluster.reason,
  };
}

async function persistFunderHash(db: Pool, address: string, hash: string | null): Promise<void> {
  await db.query("UPDATE v2_users SET first_funder_hash = $2 WHERE address = $1", [address, hash]);
}

async function peersForHash(db: Pool, hash: string): Promise<ClusterWalletInput[]> {
  const { rows } = await db.query<{ address: string; first_funder_hash: string }>(
    "SELECT address, first_funder_hash FROM v2_users WHERE first_funder_hash = $1",
    [hash],
  );
  return rows.map((row) => ({ walletId: row.address, firstFunder: row.first_funder_hash }));
}

/**
 * Observe funding for one wallet and return the live cluster signal.
 * Best-effort: any failure abstains and never throws to the caller.
 *
 * When Alchemy is unavailable, a previously stored hash is still
 * clustered against the current peer set — the observation does not
 * go stale just because this request could not re-read history.
 */
export async function observeFundingCluster(
  db: Pool,
  address: string,
  activityScore: number,
): Promise<FundingClusterSignal> {
  const wallet = normalizeAddress(address);
  try {
    const provider = createAlchemyHistoryProvider();
    let hash: string | null = null;
    if (provider.available()) {
      const features = await fetchHistoryFeatures(provider, wallet);
      if (features.available) {
        hash = features.firstFunderHash;
        await persistFunderHash(db, wallet, hash).catch(() => null);
      }
    }
    if (hash === null) {
      const stored = await db.query<{ first_funder_hash: string | null }>(
        "SELECT first_funder_hash FROM v2_users WHERE address = $1",
        [wallet],
      );
      hash = stored.rows[0]?.first_funder_hash ?? null;
    }
    if (!hash) {
      return unknownFundingSignal(
        activityScore,
        provider.available()
          ? "history read found no incoming funding transfer"
          : "funding history unavailable — set SPIRALID_ALCHEMY_API_KEY to enable cluster detection",
      );
    }
    const peers = await peersForHash(db, hash);
    // Cluster by the stored hash itself: peers already share it, so
    // firstFunder is the hash (hashIdentifier is idempotent on the
    // 12-hex form only if we pass the hash as the identifier — the
    // detector hashes whatever it is given, so using the stored hash
    // as firstFunder still groups the same wallets together).
    return clusterSignalFromPeers(wallet, hash, peers, activityScore);
  } catch {
    return unknownFundingSignal(activityScore, "funding cluster observation failed");
  }
}

/** Read the stored cluster signal without a history fetch. */
export async function storedFundingCluster(
  db: Pool,
  address: string,
  activityScore: number,
): Promise<FundingClusterSignal> {
  const wallet = normalizeAddress(address);
  try {
    const stored = await db.query<{ first_funder_hash: string | null }>(
      "SELECT first_funder_hash FROM v2_users WHERE address = $1",
      [wallet],
    );
    const hash = stored.rows[0]?.first_funder_hash ?? null;
    if (!hash) {
      return unknownFundingSignal(activityScore, "funding source not yet observed — recheck the score");
    }
    const peers = await peersForHash(db, hash);
    return clusterSignalFromPeers(wallet, hash, peers, activityScore);
  } catch {
    return unknownFundingSignal(activityScore, "funding cluster lookup failed");
  }
}
