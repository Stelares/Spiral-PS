import {
  createPublicClient,
  fallback,
  http,
  type Address,
  type Chain,
} from "viem";
import {
  arbitrum,
  base,
  mainnet,
  optimism,
  polygon,
  polygonAmoy,
} from "viem/chains";
import { normalizeAddress } from "./address";

/**
 * Humanity score, computed only on the server.
 *
 * Signals (public RPCs, no paid keys): transaction count (nonce) and native
 * balance presence on Ethereum, Polygon PoS, Base, Arbitrum and Optimism,
 * plus a small testnet signal from Polygon Amoy. Points per network use
 * diminishing returns — `cap * (1 - exp(-txCount / scale))` — so farming
 * one cheap network saturates far below the seal, while a wallet with real
 * mainnet history (especially across networks) reaches it. A breadth bonus
 * rewards activity on multiple mainnets and a small bonus rewards holding a
 * native balance. Total is clamped to 0-100 points, exposed as 0-1; the
 * score leg of the Verified Human bar is >= 0.5 (50 points) — the seal
 * itself also needs a fresh human check and a wallet active 90+ days
 * (see lib/verification.ts).
 *
 * This is an activity-based score — it is not a zero-knowledge proof by
 * itself, and the site copy says so plainly. Weights are documented in
 * SECURITY.md ("Humanity score engine").
 *
 * The score is ONE input to the Verified Human bar, not the bar
 * itself (lib/verification.ts, option A): score >= 50 AND a fresh
 * human check passed AND the wallet's first-seen activity >= 90 days
 * old. A wallet first verified before that bar existed keeps its seal
 * while its score is fresh (grandfathering, until the next 90-day
 * pass revalidation). Nothing here decides the seal on its own.
 *
 * Resilience: every network is read through several public RPC fallbacks
 * with a short timeout. A network that cannot be reached is reported as
 * unavailable in the breakdown instead of counting as zero activity, and
 * callers must not overwrite a stored score with a partial result that is
 * lower. Results are cached per wallet for a short window.
 */

/**
 * Verified Human bar — THE single source for the seal thresholds
 * (DUP-A2). Score 0.5 (50/100) and wallet age 90 days used to live
 * as three independent constants (here, lib/trust-engine.ts and
 * lib/verification.ts) plus band literals in lib/zk.ts and
 * lib/credential.ts; changing the bar in one place left V1, V2
 * (shadow) and ZK/credential disagreeing about who is Verified
 * Human. Those files now import from here (keeping re-exports under
 * their old names where external importers exist). Values unchanged.
 */
export const VERIFIED_THRESHOLD = 0.5;
/** Alias of VERIFIED_THRESHOLD under the name lib/verification.ts used. */
export const VERIFIED_HUMAN_MIN_SCORE = VERIFIED_THRESHOLD;
/** Wallet first-seen age floor for the Verified Human bar. */
export const VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS = 90;
/** Upper band edge: scores >= 0.75 are the top band (75–100). */
export const SCORE_BAND_HIGH_THRESHOLD = 0.75;

/** Numeric score band (0 = below 50, 1 = 50–74, 2 = 75–100). */
export function scoreBandIndex(score: number): 0 | 1 | 2 {
  if (score >= SCORE_BAND_HIGH_THRESHOLD) return 2;
  if (score >= VERIFIED_THRESHOLD) return 1;
  return 0;
}

/** Score 0–1 as whole points 0–100 (e.g. 0.92 → 92). */
export function scoreToPct(score: number): number {
  return Math.round(score * 100);
}

export interface NetworkSignal {
  id: string;
  label: string;
  testnet: boolean;
  /** Transactions sent from the wallet (nonce); null when unreachable. */
  txCount: number | null;
  /** Whether the wallet holds any native balance; null when unreachable. */
  hasBalance: boolean | null;
  /** Activity points earned on this network (0 when unreachable). */
  points: number;
  /** Maximum activity points this network can contribute. */
  maxPoints: number;
}

export interface HumanityResult {
  /** 0-1, for API compatibility. */
  score: number;
  isVerified: boolean;
  /** Total transactions counted across reachable networks. */
  txCount: number | null;
  breakdown: NetworkSignal[];
  /** Mainnet networks with meaningful activity (>= 3 transactions). */
  activeNetworks: number;
  /** Points from the multi-network breadth bonus. */
  breadthPoints: number;
  /** Points from native-balance presence. */
  balancePoints: number;
  /** Networks successfully read / total networks attempted. */
  checkedNetworks: number;
  totalNetworks: number;
  /** True when every network answered. */
  complete: boolean;
}

interface NetworkConfig {
  id: string;
  label: string;
  chain: Chain;
  testnet: boolean;
  /** Activity point cap for this network. */
  cap: number;
  /** Diminishing-returns scale: txCount where ~63% of the cap is earned. */
  scale: number;
  rpcUrls: string[];
}

const NETWORKS: NetworkConfig[] = [
  {
    id: "ethereum",
    label: "Ethereum",
    chain: mainnet,
    testnet: false,
    cap: 55,
    scale: 15,
    rpcUrls: [
      "https://ethereum-rpc.publicnode.com",
      "https://eth.drpc.org",
      "https://cloudflare-eth.com",
    ],
  },
  {
    id: "polygon",
    label: "Polygon",
    chain: polygon,
    testnet: false,
    cap: 22,
    scale: 25,
    rpcUrls: [
      "https://polygon-bor-rpc.publicnode.com",
      "https://polygon.drpc.org",
      "https://polygon-rpc.com",
    ],
  },
  {
    id: "base",
    label: "Base",
    chain: base,
    testnet: false,
    cap: 22,
    scale: 25,
    rpcUrls: [
      "https://base-rpc.publicnode.com",
      "https://base.drpc.org",
      "https://mainnet.base.org",
    ],
  },
  {
    id: "arbitrum",
    label: "Arbitrum",
    chain: arbitrum,
    testnet: false,
    cap: 18,
    scale: 25,
    rpcUrls: [
      "https://arbitrum-one-rpc.publicnode.com",
      "https://arbitrum.drpc.org",
      "https://arb1.arbitrum.io/rpc",
    ],
  },
  {
    id: "optimism",
    label: "Optimism",
    chain: optimism,
    testnet: false,
    cap: 18,
    scale: 25,
    rpcUrls: [
      "https://optimism-rpc.publicnode.com",
      "https://optimism.drpc.org",
      "https://mainnet.optimism.io",
    ],
  },
  {
    id: "polygon-amoy",
    label: "Polygon Amoy (testnet)",
    chain: polygonAmoy,
    testnet: true,
    cap: 5,
    scale: 25,
    rpcUrls: [
      process.env.POLYGON_AMOY_RPC_URL,
      "https://polygon-amoy.drpc.org",
      "https://polygon-amoy-bor-rpc.publicnode.com",
      "https://polygon-amoy.gateway.tenderly.co",
    ].filter((u): u is string => Boolean(u)),
  },
];

/** A mainnet counts as "active" for the breadth bonus at this many txs. */
const ACTIVE_TX_THRESHOLD = 3;
/** Breadth bonus by number of active mainnets (index = count). */
const BREADTH_POINTS = [0, 0, 5, 9, 12, 14];
/** Native-balance presence: points per mainnet, capped in total. */
const BALANCE_POINTS_PER_NETWORK = 2;
const BALANCE_POINTS_CAP = 6;

const clients = new Map<string, ReturnType<typeof createPublicClient>>();
function clientFor(network: NetworkConfig) {
  let client = clients.get(network.id);
  if (!client) {
    client = createPublicClient({
      chain: network.chain,
      transport: fallback(
        network.rpcUrls.map((url) => http(url, { timeout: 4_000, retryCount: 0 })),
        { rank: false },
      ),
    });
    clients.set(network.id, client);
  }
  return client;
}

export interface RawSignal {
  txCount: number | null;
  hasBalance: boolean | null;
}

export type SignalFetcher = (
  networkId: string,
  address: string,
) => Promise<RawSignal>;

async function fetchSignal(network: NetworkConfig, address: string): Promise<RawSignal> {
  const client = clientFor(network);
  const [tx, balance] = await Promise.allSettled([
    client.getTransactionCount({ address: address as Address }),
    client.getBalance({ address: address as Address }),
  ]);
  return {
    txCount: tx.status === "fulfilled" ? tx.value : null,
    hasBalance: balance.status === "fulfilled" ? balance.value > BigInt(0) : null,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Pure scoring from raw per-network signals; exported for tests. */
export function scoreFromSignals(
  raw: Record<string, RawSignal>,
): Omit<HumanityResult, "txCount"> & { txCount: number | null } {
  const breakdown: NetworkSignal[] = NETWORKS.map((network) => {
    const signal = raw[network.id] ?? { txCount: null, hasBalance: null };
    const points =
      signal.txCount === null
        ? 0
        : network.cap * (1 - Math.exp(-signal.txCount / network.scale));
    return {
      id: network.id,
      label: network.label,
      testnet: network.testnet,
      txCount: signal.txCount,
      hasBalance: signal.hasBalance,
      points: round1(points),
      maxPoints: network.cap,
    };
  });

  const mainnets = breakdown.filter((n) => !n.testnet);
  const activeNetworks = mainnets.filter(
    (n) => (n.txCount ?? 0) >= ACTIVE_TX_THRESHOLD,
  ).length;
  const breadthPoints = BREADTH_POINTS[Math.min(activeNetworks, BREADTH_POINTS.length - 1)];
  const balancePoints = Math.min(
    mainnets.filter((n) => n.hasBalance).length * BALANCE_POINTS_PER_NETWORK,
    BALANCE_POINTS_CAP,
  );

  const activityPoints = breakdown.reduce((sum, n) => sum + n.points, 0);
  const totalPoints = Math.min(100, activityPoints + breadthPoints + balancePoints);
  const score = Math.round((totalPoints / 100) * 1000) / 1000;

  const checked = breakdown.filter((n) => n.txCount !== null);
  return {
    score,
    isVerified: score >= VERIFIED_THRESHOLD,
    txCount: checked.length
      ? checked.reduce((sum, n) => sum + (n.txCount ?? 0), 0)
      : null,
    breakdown,
    activeNetworks,
    breadthPoints,
    balancePoints,
    checkedNetworks: checked.length,
    totalNetworks: breakdown.length,
    complete: checked.length === breakdown.length,
  };
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { expires: number; result: HumanityResult }>();
const inFlight = new Map<string, Promise<HumanityResult>>();

export async function humanityScore(
  address: string,
  fetcher?: SignalFetcher,
): Promise<HumanityResult> {
  const key = normalizeAddress(address);
  if (!fetcher) {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.result;
    const pending = inFlight.get(key);
    if (pending) return pending;
  }

  const run = (async (): Promise<HumanityResult> => {
    const entries = await Promise.all(
      NETWORKS.map(async (network) => {
        const signal = fetcher
          ? await fetcher(network.id, key).catch(() => ({
              txCount: null,
              hasBalance: null,
            }))
          : await fetchSignal(network, key).catch(() => ({
              txCount: null,
              hasBalance: null,
            }));
        return [network.id, signal] as const;
      }),
    );
    return scoreFromSignals(Object.fromEntries(entries));
  })();

  if (!fetcher) {
    inFlight.set(key, run);
    try {
      const result = await run;
      // Only cache results that actually read something; a total outage
      // should be retried on the next request, not remembered.
      if (result.checkedNetworks > 0) {
        if (cache.size > 1000) cache.clear();
        cache.set(key, { expires: Date.now() + CACHE_TTL_MS, result });
      }
      return result;
    } finally {
      inFlight.delete(key);
    }
  }
  return run;
}

let healthCache: { expires: number; healthy: boolean } | null = null;

/** Healthy when at least one score network answers a block-number read. */
export async function rpcHealthy(): Promise<boolean> {
  if (healthCache && healthCache.expires > Date.now()) return healthCache.healthy;
  const checks = NETWORKS.filter((n) => !n.testnet).map((network) =>
    clientFor(network)
      .getBlockNumber()
      .then(() => true),
  );
  const healthy = await Promise.any(checks).catch(() => false);
  healthCache = { expires: Date.now() + 30_000, healthy };
  return healthy;
}
