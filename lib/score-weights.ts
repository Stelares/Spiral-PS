/**
 * Documented humanity-score weights — the same numbers lib/score.ts
 * uses to compute points. Kept in a client-safe module (no viem, no
 * RPC) so the dashboard and the public pass can show the formula
 * without pulling the scoring engine into the browser bundle.
 *
 * A test (scripts/test-score-transparency.ts) asserts these values
 * stay identical to the live adapters in lib/score.ts.
 */

export interface NetworkWeight {
  id: string;
  label: string;
  testnet: boolean;
  /** Activity point cap for this network. */
  cap: number;
  /** Diminishing-returns scale: txCount where ~63% of the cap is earned. */
  scale: number;
  /** Public block explorer address page prefix (address appended). */
  explorerAddressBase: string;
}

/** Live EVM networks, in score-breakdown order. */
export const SCORE_NETWORK_WEIGHTS: readonly NetworkWeight[] = [
  {
    id: "ethereum",
    label: "Ethereum",
    testnet: false,
    cap: 55,
    scale: 15,
    explorerAddressBase: "https://etherscan.io/address/",
  },
  {
    id: "polygon",
    label: "Polygon",
    testnet: false,
    cap: 22,
    scale: 25,
    explorerAddressBase: "https://polygonscan.com/address/",
  },
  {
    id: "base",
    label: "Base",
    testnet: false,
    cap: 22,
    scale: 25,
    explorerAddressBase: "https://basescan.org/address/",
  },
  {
    id: "arbitrum",
    label: "Arbitrum",
    testnet: false,
    cap: 18,
    scale: 25,
    explorerAddressBase: "https://arbiscan.io/address/",
  },
  {
    id: "optimism",
    label: "Optimism",
    testnet: false,
    cap: 18,
    scale: 25,
    explorerAddressBase: "https://optimistic.etherscan.io/address/",
  },
  {
    id: "polygon-amoy",
    label: "Polygon Amoy (testnet)",
    testnet: true,
    cap: 5,
    scale: 25,
    explorerAddressBase: "https://amoy.polygonscan.com/address/",
  },
];

/** A mainnet counts as "active" for the breadth bonus at this many txs. */
export const ACTIVE_TX_THRESHOLD = 3;
/** Breadth bonus by number of active mainnets (index = count). */
export const BREADTH_POINTS = [0, 0, 5, 9, 12, 14] as const;
/** Native-balance presence: points per mainnet, capped in total. */
export const BALANCE_POINTS_PER_NETWORK = 2;
export const BALANCE_POINTS_CAP = 6;
/** Score bar of the Verified Human seal, in whole points. */
export const SEAL_SCORE_POINTS = 50;

export function networkWeight(id: string): NetworkWeight | undefined {
  return SCORE_NETWORK_WEIGHTS.find((n) => n.id === id);
}

/** Public explorer URL for a wallet on one score network, or null. */
export function explorerAddressUrl(networkId: string, address: string): string | null {
  const weight = networkWeight(networkId);
  if (!weight) return null;
  const clean = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) return null;
  return `${weight.explorerAddressBase}${clean}`;
}

/**
 * Activity points for one network, matching lib/score.ts:
 * `cap * (1 - exp(-txCount / scale))`, rounded to 1 decimal.
 */
export function activityPointsFor(txCount: number, cap: number, scale: number): number {
  if (txCount <= 0 || cap <= 0 || scale <= 0) return 0;
  return Math.round(cap * (1 - Math.exp(-txCount / scale)) * 10) / 10;
}
