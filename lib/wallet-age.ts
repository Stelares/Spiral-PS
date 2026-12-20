import { createPublicClient, fallback, http, type Address, type Chain } from "viem";
import { arbitrum, base, mainnet, optimism, polygon } from "viem/chains";
import { normalizeAddress } from "./address";

/**
 * Wallet-age source — first-seen on-chain activity.
 *
 * The Trust Engine v2 takes an OPTIONAL `walletAgeDays` (days since
 * the wallet's first transaction). Until now no production source for
 * that number existed: lib/score.ts only reads txCount/balance. This
 * module is that source, built on the SAME public RPCs the score
 * already uses — no new service, no API key, no paid provider,
 * no new data collection (the address is already read by the score).
 *
 * Method: binary search over block numbers for the first block where
 * the address nonce is >= 1 (a sent transaction landed in that
 * block). The search probes several blocks per round in parallel, so
 * it finishes in ~6 rounds instead of ~25 sequential calls. The
 * block's timestamp gives the age in days.
 *
 * Two entry points:
 *  - `lookupWalletAgeDays` — Ethereum only (the validated baseline).
 *  - `lookupWalletAgeDaysMultiChain` — earliest first activity
 *    across Ethereum, Polygon, Base, Arbitrum and Optimism, run in
 *    parallel. A wallet that started on an L2 is no longer read as
 *    younger than it is. The shadow path uses the multi-chain
 *    lookup by default.
 *
 * Hard limits, by design:
 *  - EVM chains only, and only sent transactions count (nonce >= 1).
 *    A wallet whose first activity was receiving funds, or on an
 *    uncovered chain, reads as younger than it is (or unknown).
 *    Age is a lower-bound signal, never a fraud signal: unknown age
 *    caps V2 dimensions at 85, it never accuses.
 *  - Best-effort with a hard timeout (default 8 s). On ANY failure
 *    (RPC outage, timeout, no tx ever sent) it returns null =
 *    unknown age. Callers MUST treat null as "unknown", never as 0.
 *  - Results are cached in memory (24 h, max 1000 addresses): age
 *    only grows, and a re-verify within a day must not pay for the
 *    search twice. ONLY a completed search is cached: a null from a
 *    timeout or RPC failure is transient, so it is NOT cached — a
 *    wallet that timed out once must be re-probed on the next
 *    verify instead of staying "age unknown" for 24 h and
 *    depressing the shadow `walletAgeKnownRate`. A null from a
 *    search that completed (nonce 0 at the latest block — the wallet
 *    truly never sent a tx) is a fact and stays cached.
 *  - This module never decides anything. It only supplies an
 *    optional input to the pure Trust Engine; V1 never sees it.
 */

export interface WalletAgeProbe {
  latestBlock(): Promise<bigint>;
  /** Nonce of `address` as of `block` (0 = no tx sent yet). */
  nonceAt(block: bigint): Promise<number>;
  /** Unix timestamp (seconds) of `block`. */
  blockTimestamp(block: bigint): Promise<number>;
}

const ETH_RPC_URLS = [
  "https://ethereum-rpc.publicnode.com",
  "https://eth.drpc.org",
  "https://cloudflare-eth.com",
];

/**
 * EVM chains the wallet-age source covers. Same public RPCs the
 * score (`lib/score.ts`) already reads — no new service, no key.
 * A wallet whose first activity was on Polygon/Base/Arbitrum/
 * Optimism reads as younger (or unknown) on Ethereum alone; the
 * multi-chain lookup (below) takes the earliest first activity
 * across all five, so age-known coverage follows the wallet, not
 * just its Ethereum history.
 */
export interface WalletAgeChainConfig {
  id: string;
  chain: Chain;
  rpcUrls: string[];
}

export const WALLET_AGE_CHAINS: readonly WalletAgeChainConfig[] = [
  { id: "ethereum", chain: mainnet, rpcUrls: ETH_RPC_URLS },
  {
    id: "polygon",
    chain: polygon,
    rpcUrls: [
      "https://polygon-bor-rpc.publicnode.com",
      "https://polygon.drpc.org",
      "https://polygon-rpc.com",
    ],
  },
  {
    id: "base",
    chain: base,
    rpcUrls: [
      "https://base-rpc.publicnode.com",
      "https://base.drpc.org",
      "https://mainnet.base.org",
    ],
  },
  {
    id: "arbitrum",
    chain: arbitrum,
    rpcUrls: [
      "https://arbitrum-one-rpc.publicnode.com",
      "https://arbitrum.drpc.org",
      "https://arb1.arbitrum.io/rpc",
    ],
  },
  {
    id: "optimism",
    chain: optimism,
    rpcUrls: [
      "https://optimism-rpc.publicnode.com",
      "https://optimism.drpc.org",
      "https://mainnet.optimism.io",
    ],
  },
] as const;

function defaultProbeForChain(address: string, config: WalletAgeChainConfig): WalletAgeProbe {
  const client = createPublicClient({
    chain: config.chain,
    transport: fallback(
      config.rpcUrls.map((url) => http(url, { timeout: 4_000, retryCount: 0 })),
      { rank: false },
    ),
  });
  const addr = address as Address;
  return {
    latestBlock: () => client.getBlockNumber(),
    nonceAt: (block) => client.getTransactionCount({ address: addr, blockNumber: block }),
    blockTimestamp: async (block) => {
      const b = await client.getBlock({ blockNumber: block });
      return Number(b.timestamp);
    },
  };
}

function defaultProbe(address: string): WalletAgeProbe {
  return defaultProbeForChain(address, WALLET_AGE_CHAINS[0]);
}

/** Probes per round of the bracket search. 12 probes divide the range by 13 per round. */
const PROBES_PER_ROUND = 12;
/** Rounds cap: 13^8 >> 24M blocks, so 8 rounds always converge. */
const MAX_ROUNDS = 8;

export interface WalletAgeOptions {
  /** Overall budget for the whole lookup; on expiry returns null (unknown). */
  timeoutMs?: number;
  /** Injectable probe (tests / alternate chains). Defaults to public Ethereum RPCs. */
  probe?: WalletAgeProbe;
  /** Skip the cache (tests). */
  noCache?: boolean;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ageCache = new Map<string, { expires: number; ageDays: number | null }>();

export function clearWalletAgeCache(): void {
  ageCache.clear();
}

/**
 * Days since the wallet's first sent Ethereum transaction, or null
 * when unknown (never sent an Ethereum tx, RPC failure, or timeout).
 * Never throws. Only a search that COMPLETED is cached (see below);
 * a timeout / RPC failure returns null without caching it, so the
 * next verify re-probes instead of reusing a transient null.
 */
export async function lookupWalletAgeDays(
  address: string,
  opts: WalletAgeOptions = {},
): Promise<number | null> {
  const key = normalizeAddress(address);
  if (!opts.noCache) {
    const hit = ageCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.ageDays;
  }
  const { age, settled } = await lookupWalletAgeDaysSettled(key, opts);
  // Only cache a completed search. A timeout / RPC failure is
  // transient: caching its null would pin the wallet as "age
  // unknown" for 24 h even after the RPCs recover, depressing the
  // shadow walletAgeKnownRate. A completed search that found no
  // activity (null) is a fact and stays cached.
  if (!opts.noCache && settled) {
    if (ageCache.size >= 1000) ageCache.clear();
    ageCache.set(key, { expires: Date.now() + CACHE_TTL_MS, ageDays: age });
  }
  return age;
}

/**
 * The lookup with its completion flag. `settled` is true only when
 * the binary search itself finished — with an age, or with a
 * definitive null (nonce 0 at the latest block, i.e. the wallet
 * truly never sent a tx). A timeout or a probe throw is unsettled:
 * the null it produces says nothing about the wallet.
 */
async function lookupWalletAgeDaysSettled(
  address: string,
  opts: WalletAgeOptions,
): Promise<{ age: number | null; settled: boolean }> {
  const timeoutMs = opts.timeoutMs ?? 8_000;
  try {
    return await Promise.race([
      findFirstActivityAgeDays(address, opts.probe ?? defaultProbe(address))
        .then((age) => ({ age, settled: true as const }))
        .catch(() => ({ age: null as number | null, settled: false as const })),
      new Promise<{ age: null; settled: false }>((resolve) =>
        setTimeout(() => resolve({ age: null, settled: false }), timeoutMs),
      ),
    ]);
  } catch {
    return { age: null, settled: false };
  }
}

async function findFirstActivityAgeDays(
  address: string,
  probe: WalletAgeProbe,
): Promise<number | null> {
  const latest = await probe.latestBlock();
  if (latest <= 0n) return null;
  // Never sent a tx on this chain: no first activity to age.
  if ((await probe.nonceAt(latest)) === 0) return null;

  // lo = last block known with nonce 0 (block 0 has nonce 0 by definition).
  // hi = first block known with nonce >= 1.
  let lo = 0n;
  let hi = latest;
  for (let round = 0; round < MAX_ROUNDS && hi - lo > 1n; round++) {
    const span = hi - lo;
    const step = span / BigInt(PROBES_PER_ROUND + 1) || 1n;
    const points: bigint[] = [];
    for (let i = 1; i <= PROBES_PER_ROUND; i++) {
      const b = lo + step * BigInt(i);
      if (b > lo && b < hi) points.push(b);
    }
    if (points.length === 0) break;
    const nonces = await Promise.all(points.map((b) => probe.nonceAt(b)));
    for (let i = 0; i < points.length; i++) {
      if (nonces[i] === 0) {
        if (points[i] > lo) lo = points[i];
      } else if (points[i] < hi) {
        hi = points[i];
      }
    }
  }
  // hi is the first block with nonce >= 1 (converged when hi - lo <= 1).
  const firstTs = await probe.blockTimestamp(hi);
  const ageSeconds = Math.floor(Date.now() / 1000) - firstTs;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return null;
  return Math.floor(ageSeconds / 86_400);
}

export interface MultiChainWalletAgeOptions {
  /** Per-chain budget; a slow chain goes unknown instead of blocking the rest. */
  timeoutMsPerChain?: number;
  /** Injectable probe per chain id (tests / alternate RPCs). */
  probeForChain?: (chainId: string) => WalletAgeProbe | undefined;
  /** Skip the cache (tests). */
  noCache?: boolean;
}

const multiChainCache = new Map<string, { expires: number; ageDays: number | null }>();

/**
 * Days since the wallet's first sent transaction on ANY covered
 * chain (Ethereum, Polygon, Base, Arbitrum, Optimism) — the
 * earliest first activity wins, so a wallet that started on an L2
 * is no longer read as younger than it is. Chains run in parallel;
 * a chain that fails or times out contributes "unknown" for that
 * chain only. Returns null only when no chain knows any activity.
 * Never throws. The single-chain `lookupWalletAgeDays` (Ethereum
 * only) is unchanged and stays the validated baseline.
 */
export async function lookupWalletAgeDaysMultiChain(
  address: string,
  opts: MultiChainWalletAgeOptions = {},
): Promise<number | null> {
  const key = `multi:${normalizeAddress(address)}`;
  if (!opts.noCache) {
    const hit = multiChainCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.ageDays;
  }
  const timeoutMsPerChain = opts.timeoutMsPerChain ?? 8_000;
  const perChain = await Promise.all(
    WALLET_AGE_CHAINS.map(async (config) => {
      try {
        const probe =
          opts.probeForChain?.(config.id) ?? defaultProbeForChain(address, config);
        return await lookupWalletAgeDaysSettled(address, {
          probe,
          timeoutMs: timeoutMsPerChain,
        });
      } catch {
        return { age: null as number | null, settled: false as const };
      }
    }),
  );
  const known = perChain
    .map((r) => r.age)
    .filter((age): age is number => age !== null);
  const result = known.length === 0 ? null : Math.max(...known);
  // Same rule as the single-chain cache: only cache a fully
  // completed observation. If any chain timed out or failed, the
  // combined result is a lower bound that could improve — caching
  // it (in particular a null) would pin the wallet as younger /
  // unknown for 24 h on a transient failure.
  const allSettled = perChain.every((r) => r.settled);
  if (!opts.noCache && allSettled) {
    if (multiChainCache.size >= 1000) multiChainCache.clear();
    multiChainCache.set(key, { expires: Date.now() + CACHE_TTL_MS, ageDays: result });
  }
  return result;
}
