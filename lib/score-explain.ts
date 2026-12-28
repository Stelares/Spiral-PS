/**
 * Score transparency (Area 1) — pure presentation derivation from a
 * score breakdown. NO imports: DashboardClient (client component)
 * uses this, and importing lib/score.ts there would pull viem into
 * the browser bundle (~144 KB dead code, proven 2026-12-20). The
 * shape below is structural, so both the server HumanityResult and
 * the dashboard's local NetworkSignal fit it.
 *
 * This file explains the score, it never computes it. The constants
 * mirror lib/score.ts — BREADTH_POINTS table ([0,0,5,9,12,14]),
 * BALANCE_POINTS_PER_NETWORK (2) / BALANCE_POINTS_CAP (6) and
 * ACTIVE_TX_THRESHOLD (3) — and are pinned by scripts/test-score.ts
 * ("explain mirrors" checks), so a formula change fails loudly
 * instead of silently desyncing the explanation. If the formula
 * changes, update this file and its strings in the same commit.
 *
 * It also builds the verifiable on-chain evidence links (public
 * explorer URLs) for a breakdown — the Area 1 "check it yourself"
 * half. The explorer bases are the only new constants here: the
 * score engine (lib/score.ts) does not know about explorers, and
 * this module must stay viem-free so client components can use it.
 */

/** The most the breadth bonus can pay (5 active mainnets). */
export const BREADTH_MAX_POINTS = 14;
/** The most the balance bonus can pay (3 mainnets x 2 pts). */
export const BALANCE_MAX_POINTS = 6;
/** Balance points earned per mainnet holding a native balance. */
export const BALANCE_POINTS_PER_NETWORK = 2;
/** A mainnet counts as active for the breadth bonus at this many txs. */
export const ACTIVE_TX_THRESHOLD = 3;
/** Mainnets in the live score (everything except the Amoy testnet). */
export const MAINNET_COUNT = 5;

export interface ExplainSignal {
  id: string;
  label: string;
  testnet: boolean;
  txCount: number | null;
  hasBalance: boolean | null;
  points: number;
  maxPoints: number;
  error?: "timeout" | "unreachable" | string | null;
}

/** Points still available on one network (cap minus points, 1 decimal). */
export function networkHeadroom(signal: ExplainSignal): number {
  return Math.max(0, Math.round((signal.maxPoints - signal.points) * 10) / 10);
}

/**
 * Why a network scored what it did, from its visible numbers only.
 * - unavailable: the read failed — the breakdown carries the reason.
 * - no-activity: no transactions yet on this network.
 * - below-active: some activity, but under 3 txs, so it does not
 *   count as active for the breadth bonus (mainnets only).
 * - near-cap: less than 1 point of headroom left — more transactions
 *   here add (almost) nothing.
 * - diminishing: the normal case — points grow with transactions,
 *   but each new one adds a little less than the last.
 */
export type NetworkWhyKind =
  | "unavailable"
  | "no-activity"
  | "below-active"
  | "near-cap"
  | "diminishing";

export function networkWhy(signal: ExplainSignal): NetworkWhyKind {
  if (signal.txCount === null) return "unavailable";
  if (signal.txCount === 0) return "no-activity";
  if (!signal.testnet && signal.txCount < ACTIVE_TX_THRESHOLD) return "below-active";
  if (networkHeadroom(signal) < 1) return "near-cap";
  return "diminishing";
}

export type ImproveItem =
  | {
      kind: "network";
      label: string;
      points: number;
      maxPoints: number;
      /** Points still available on this network. */
      headroom: number;
    }
  | {
      kind: "breadth";
      /** Mainnets with 3+ transactions today. */
      activeNetworks: number;
      breadthPoints: number;
      /** Mainnets that could still become active. */
      missingNetworks: number;
      /** Breadth points still available (max 14 minus current). */
      availablePoints: number;
    }
  | {
      kind: "balance";
      balancePoints: number;
      /** Mainnets that could still add balance points. */
      missingNetworks: number;
      /** Balance points still available (max 6 minus current). */
      availablePoints: number;
    };

/**
 * Actionable "how to improve your score" items, derived from the
 * actual breakdown — never from an invented factor. Only what the
 * formula pays for: headroom on networks that were read (top 3,
 * biggest first), breadth points still available, balance points
 * still available. An empty list means the score is at the ceiling
 * of this formula.
 */
export function improvementItems(input: {
  breakdown: ExplainSignal[];
  activeNetworks: number;
  breadthPoints: number;
  balancePoints: number;
}): ImproveItem[] {
  const items: ImproveItem[] = [];
  const networks = input.breakdown
    .filter((n) => n.txCount !== null && networkHeadroom(n) >= 1)
    .map((n) => ({
      kind: "network" as const,
      label: n.label,
      points: n.points,
      maxPoints: n.maxPoints,
      headroom: networkHeadroom(n),
    }))
    .sort((a, b) => b.headroom - a.headroom)
    .slice(0, 3);
  items.push(...networks);

  const mainnetCount = input.breakdown.filter((n) => !n.testnet).length || MAINNET_COUNT;
  if (input.activeNetworks < mainnetCount) {
    items.push({
      kind: "breadth",
      activeNetworks: input.activeNetworks,
      breadthPoints: input.breadthPoints,
      missingNetworks: mainnetCount - input.activeNetworks,
      availablePoints: BREADTH_MAX_POINTS - input.breadthPoints,
    });
  }
  if (input.balancePoints < BALANCE_MAX_POINTS) {
    const available = BALANCE_MAX_POINTS - input.balancePoints;
    items.push({
      kind: "balance",
      balancePoints: input.balancePoints,
      missingNetworks: available / BALANCE_POINTS_PER_NETWORK,
      availablePoints: available,
    });
  }
  return items;
}

/** Public block-explorer address-page prefix per score network. */
export const EXPLORER_ADDRESS_BASES: Readonly<Record<string, string>> = {
  ethereum: "https://etherscan.io/address/",
  polygon: "https://polygonscan.com/address/",
  base: "https://basescan.org/address/",
  arbitrum: "https://arbiscan.io/address/",
  optimism: "https://optimistic.etherscan.io/address/",
  "polygon-amoy": "https://amoy.polygonscan.com/address/",
};

/**
 * Public explorer URL for a wallet on one score network, or null.
 * The address is validated (0x + 40 hex chars) so a malformed
 * address yields no link instead of a broken one; an unknown
 * network id yields null.
 */
export function explorerAddressUrl(networkId: string, address: string): string | null {
  const base = EXPLORER_ADDRESS_BASES[networkId];
  if (!base) return null;
  const clean = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) return null;
  return `${base}${clean}`;
}

/** Explorer links for every readable network, keyed by network id. */
export function explorerLinksFor(
  address: string | null | undefined,
  breakdown: readonly { id: string }[],
): Record<string, string> {
  if (!address) return {};
  const out: Record<string, string> = {};
  for (const signal of breakdown) {
    const url = explorerAddressUrl(signal.id, address);
    if (url) out[signal.id] = url;
  }
  return out;
}
