import { createHash } from "node:crypto";
import { loadSybilConfig, SYBIL_CONFIG_DEFAULTS } from "./sybil-config";

/**
 * Sybil cluster detection by common funding source — SHADOW ONLY,
 * never a decision.
 *
 * Phase 3 (2026-12-26, local only): a pure detector over a list of
 * wallets with funding-source identifiers (first funder address /
 * funding tx hash). Wallets that share a funding source form a
 * cluster. The detector returns clusters with size, hashed member
 * list, and a risk label — it flags and logs ONLY. No live penalty,
 * no live wiring, no seal or score effect.
 *
 * Blocked on a data source: today `lib/score.ts` reads ONLY nonce +
 * balance via public RPC — it never reads a transaction list, so no
 * caller can supply a real first funder or funding tx hash. This
 * module is the interface + pure detector + synthetic tests. Live
 * wiring needs a transaction-history / indexer source (see
 * TRUST-ENGINE.md "Blocked / pending").
 *
 * Update 2026-12-28: the history source now EXISTS
 * (`lib/history-provider.ts` — Alchemy adapter, first funder as a
 * 12-hex hash via `DerivedHistoryFeatures.firstFunderHash`), and
 * the batch that consumes it lives in `lib/sybil-cluster-shadow.ts`
 * — SHADOW ONLY, never a decision. A single verification still
 * has no batch: clustering needs many wallets at once, so the
 * shadow batch samples recent wallets and fetches their history
 * out of band (see that module for the data gap and the cost).
 * This detector itself stays pure and unchanged in shape: it
 * accepts the pre-hashed funder directly (`firstFunderHash`) so
 * no raw funder ever crosses the boundary.
 *
 * Privacy (deliberate):
 *  - Raw addresses NEVER appear in this module's output. Cluster
 *    keys and member lists are SHA-256 hashes (first 12 hex chars)
 *    of the normalised identifier — enough to group and to count,
 *    useless to identify a wallet from the log alone.
 *  - The caller must hash before logging too: `membersHashed` and
 *    `fundingSourceHash` are the only identifiers this module
 *    returns. Do not log the input list.
 *
 * Honest limits:
 *  - A shared funder is NOT proof of Sybil. The most common shared
 *    funder in the wild is a centralised-exchange hot wallet: ten
 *    unrelated users funded from the same exchange look exactly
 *    like a ten-wallet Sybil cluster to this detector. That is why
 *    the output is a flag for human review, never a penalty — and
 *    why pairs (size 2) are not flagged at all: two wallets funded
 *    from the same place is ordinary (same exchange, same friend,
 *    same on-ramp).
 *  - Risk labels are size heuristics, not measurements: "high"
 *    means "many wallets, one funder — worth a look", not "proven
 *    Sybil". No threshold here is calibrated on real traffic.
 *  - The detector sees only what the caller supplies. A Sybil
 *    operator who funds each wallet from a different source is
 *    invisible to it.
 */

/** One wallet's funding-source identifiers. Either identifier may
 *  be supplied; at least one is needed for the wallet to cluster.
 *  `walletId` is the caller's own key for the wallet (an address or
 *  a pass id) — it is hashed before it leaves this module.
 *
 *  `firstFunderHash` (2026-12-28): a PRE-HASHED first funder, the
 *  12-hex value `hashIdentifier` already produced — the form
 *  `DerivedHistoryFeatures.firstFunderHash`
 *  (lib/history-provider.ts) carries, because the history layer
 *  never hands out a raw funder address. When present and a valid
 *  12-hex hash it is used directly as the group key (no
 *  double-hashing: a wallet supplied raw and a wallet supplied
 *  pre-hashed for the SAME funder land in the same cluster). An
 *  invalid value is ignored and the raw identifiers are tried
 *  instead — a malformed hash must never silently create its own
 *  cluster. */
export interface ClusterWalletInput {
  walletId: string;
  /** Address that first funded this wallet (optional). */
  firstFunder?: string | null;
  /** Hash of the funding transaction (optional). */
  fundingTxHash?: string | null;
  /** Pre-hashed first funder (12 hex chars, see above). */
  firstFunderHash?: string | null;
}

export type ClusterRisk = "low" | "medium" | "high";

/** A group of wallets sharing one funding source. */
export interface SybilCluster {
  /** SHA-256 (first 12 hex) of the normalised funding-source identifier. */
  fundingSourceHash: string;
  /** Which identifier the cluster was built on. */
  fundingSourceKind: "first-funder" | "funding-tx";
  /** Wallets in the cluster. */
  size: number;
  /** Member wallet ids, SHA-256 hashed (first 12 hex) — never raw. */
  membersHashed: string[];
  /** Size heuristic from configured medium/high bands. */
  risk: ClusterRisk;
  /** Plain-words reason, with the size and the caveat. */
  reason: string;
}

export interface SybilClusterReport {
  /** Clusters of size >= minClusterSize, largest first. */
  clusters: SybilCluster[];
  /** Wallets that landed in any flagged cluster. */
  flaggedWalletCount: number;
  /** Wallets supplied (including ones with no funding source). */
  totalWallets: number;
  /** Wallets with no usable funding-source identifier — unclusterable. */
  unknownFundingCount: number;
  /** Plain-words summary. */
  summary: string;
}

/** Development fallback: minimum cluster size to flag. Live value
 *  comes from `loadSybilConfig()`. Pairs stay ordinary. */
export const SYBIL_CLUSTER_MIN_SIZE = SYBIL_CONFIG_DEFAULTS.clusterFlagMin;
/** Development fallback: size >= this → "high" risk label. */
export const SYBIL_CLUSTER_HIGH_SIZE = SYBIL_CONFIG_DEFAULTS.clusterHighMin;
/** Development fallback: size >= this → "medium" risk label. */
export const SYBIL_CLUSTER_MEDIUM_SIZE = SYBIL_CONFIG_DEFAULTS.clusterMediumMin;

/** SHA-256, first 12 hex chars, of a normalised identifier.
 *  Normalisation: trim + lowercase (addresses and tx hashes are
 *  case-insensitive hex). Empty/blank → null (unusable). */
export function hashIdentifier(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const normalised = value.trim().toLowerCase();
  if (normalised.length === 0) return null;
  return createHash("sha256").update(normalised).digest("hex").slice(0, 12);
}

/** A valid pre-hashed funding-source identifier: 12 lowercase hex. */
export function isFundingSourceHash(value: string | null | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{12}$/.test(value);
}

function riskForSize(size: number): ClusterRisk {
  const config = loadSybilConfig();
  if (size >= config.clusterHighMin) return "high";
  if (size >= config.clusterMediumMin) return "medium";
  return "low";
}

/**
 * Pure: group wallets by shared funding source. Deterministic:
 * clusters are sorted largest-first (ties broken by hash, so the
 * order is stable), members are sorted by hash.
 *
 * Grouping rule: a wallet joins the cluster keyed by its first
 * funder when it has one; otherwise by its funding tx hash. A
 * wallet with neither identifier is counted in
 * `unknownFundingCount` and clusters with nothing. A wallet is
 * never in two clusters.
 *
 * The output contains HASHES ONLY — no raw address, funder, or tx
 * hash. Safe to log as-is.
 */
export function detectFundingClusters(
  wallets: ClusterWalletInput[],
  opts: { minClusterSize?: number } = {},
): SybilClusterReport {
  const minSize = opts.minClusterSize ?? loadSybilConfig().clusterFlagMin;
  const groups = new Map<string, { kind: "first-funder" | "funding-tx"; members: string[] }>();
  let unknownFundingCount = 0;

  for (const w of wallets) {
    const funderHash = isFundingSourceHash(w.firstFunderHash)
      ? w.firstFunderHash
      : hashIdentifier(w.firstFunder);
    const txHash = hashIdentifier(w.fundingTxHash);
    const memberHash = hashIdentifier(w.walletId);
    if (memberHash === null) {
      // A wallet with no usable id cannot be grouped or counted
      // meaningfully — skip it entirely (it is not "unknown
      // funding", it is unidentifiable input).
      continue;
    }
    if (funderHash !== null) {
      const key = `funder:${funderHash}`;
      const g = groups.get(key) ?? { kind: "first-funder" as const, members: [] };
      g.members.push(memberHash);
      groups.set(key, g);
    } else if (txHash !== null) {
      const key = `tx:${txHash}`;
      const g = groups.get(key) ?? { kind: "funding-tx" as const, members: [] };
      g.members.push(memberHash);
      groups.set(key, g);
    } else {
      unknownFundingCount++;
    }
  }

  const clusters: SybilCluster[] = [];
  for (const [key, g] of groups) {
    if (g.members.length < minSize) continue;
    const members = [...new Set(g.members)].sort();
    if (members.length < minSize) continue;
    const fundingSourceHash = key.split(":")[1];
    const risk = riskForSize(members.length);
    clusters.push({
      fundingSourceHash,
      fundingSourceKind: g.kind,
      size: members.length,
      membersHashed: members,
      risk,
      reason:
        `${members.length} wallets share one funding source (${g.kind}, hash ${fundingSourceHash}) — risk ${risk} by size alone. ` +
        `A shared funder is NOT proof of Sybil: a centralised-exchange hot wallet funds unrelated users the same way. Flag for human review only; never a penalty.`,
    });
  }
  clusters.sort((a, b) => b.size - a.size || a.fundingSourceHash.localeCompare(b.fundingSourceHash));

  const flaggedWalletCount = clusters.reduce((n, c) => n + c.size, 0);
  return {
    clusters,
    flaggedWalletCount,
    totalWallets: wallets.length,
    unknownFundingCount,
    summary:
      clusters.length === 0
        ? `no funding-source clusters of size >= ${minSize} in ${wallets.length} wallets (${unknownFundingCount} with no funding source on record)`
        : `${clusters.length} funding-source cluster(s) of size >= ${minSize} in ${wallets.length} wallets, ${flaggedWalletCount} wallets flagged (${unknownFundingCount} with no funding source on record) — flags only, no penalty`,
  };
}

/**
 * Pure: the cluster flag for ONE wallet, for the shadow /
 * experimental return. Returns the cluster the wallet belongs to
 * (by hashed id) or null. The caller supplies the report (computed
 * once per batch) — this lookup is O(clusters), not a re-scan.
 */
export function clusterFlagForWallet(
  report: SybilClusterReport,
  walletId: string,
): SybilCluster | null {
  const memberHash = hashIdentifier(walletId);
  if (memberHash === null) return null;
  for (const c of report.clusters) {
    if (c.membersHashed.includes(memberHash)) return c;
  }
  return null;
}
