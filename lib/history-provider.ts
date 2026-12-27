import { ACTIVITY_SPIKE_DEFAULT_WINDOW_DAYS } from "./anomaly";
import { isAddress } from "./address";
import { hashIdentifier } from "./sybil-cluster";
import type { TrustEngineExperimentalInput } from "./trust-engine";

/**
 * Transaction-history provider contract (Phase 7 — Alchemy).
 *
 * The score engine reads txCount/balance from public RPCs
 * (lib/score.ts) and never sees a transaction list — so the
 * anomaly, Sybil-cluster and decay signals in lib/anomaly.ts /
 * lib/sybil-cluster.ts abstain (dataKnown=false). This interface
 * is the read path that unblocks them, in the same spirit as
 * `ChainAdapter` (lib/chain-adapter.ts): the trust engine only
 * ever sees a HistoryProvider, and swapping the indexer means
 * adding one adapter — no change to the detectors, the seal bar,
 * or the API contract.
 *
 * Rules every provider follows:
 *  - Per-chain reads: `getTransfers(address, chainId)` returns the
 *    wallet's transfers on that chain, newest first in the fetch
 *    window, normalised to `HistoryTransfer`. A provider that
 *    cannot read a chain throws `HistoryProviderError` for it —
 *    never silently returns zeros that look like "no activity".
 *  - Sampled gas only: `getReceiptSample` reads receipts for at
 *    most the 20 most recent transfers per chain
 *    (`HISTORY_RECEIPT_SAMPLE_MAX_PER_CHAIN`). Gas is expensive
 *    to fetch per transaction; the gas-pattern detector only needs
 *    a sample, and a missing sample abstains (never flags).
 *  - No raw tx lists are ever stored: callers derive features
 *    with `deriveHistoryFeatures` and keep ONLY those (first-
 *    funder hash, last-activity day, gas stats, bridge counts).
 *    A provider must never log an address, a key, or a raw list.
 *  - No key in code: the Alchemy adapter reads its key ONLY from
 *    `SPIRALID_ALCHEMY_API_KEY` (see lib/history/alchemy.ts).
 *    When the key is absent the provider reports unavailable and
 *    everything abstains exactly as today.
 *
 * This module is pure except for `fetchHistoryFeatures`, which
 * only calls the provider it is given. It makes no network calls
 * itself and imports no RPC client.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** One normalised transfer, any direction, one chain. */
export interface HistoryTransfer {
  /** Transaction hash, lowercase. */
  hash: string;
  /** Sender, lowercase. */
  from: string;
  /** Recipient, lowercase; null for contract creation. */
  to: string | null;
  /** Amount as returned by the provider (native or token amount,
   *  decimal string). Features never depend on it — it is carried
   *  so callers can sanity-check a transfer, not for scoring. */
  value: string;
  /** Block timestamp, ms since epoch. */
  timestampMs: number;
  /** Block number. */
  blockNumber: number;
  /** Chain id, e.g. "ethereum" — matches the score breakdown key. */
  chainId: string;
  /** Provider category, e.g. "external" | "internal" | "erc20". */
  category: string;
}

/** One sampled receipt — gas only, for the gas-pattern detector. */
export interface HistoryReceipt {
  /** Transaction hash, lowercase. */
  hash: string;
  /** Gas used; null when the receipt could not be read. */
  gasUsed: number | null;
  /** Effective gas price in gwei; null when unknown. */
  effectiveGasPriceGwei: number | null;
  /** Timestamp of the transfer this receipt belongs to, when known. */
  timestampMs: number | null;
}

/** Thrown by a provider when a chain cannot be read. Callers
 *  treat this as "history unavailable for this chain", never as
 *  "no activity". The message never contains a key or a URL. */
export class HistoryProviderError extends Error {
  readonly providerId: string;
  readonly chainId?: string;

  constructor(providerId: string, message: string, chainId?: string) {
    super(message);
    this.name = "HistoryProviderError";
    this.providerId = providerId;
    this.chainId = chainId;
  }
}

/**
 * One history source's read path.
 *
 * `available()` is false when the provider cannot run at all
 * (e.g. no API key configured) — callers then abstain exactly as
 * they do today, with no fetch attempted and no latency added.
 */
export interface HistoryProvider {
  /** Stable id, e.g. "alchemy". */
  readonly id: string;
  /** Chain ids this provider reads, in order. */
  readonly chainIds: readonly string[];
  /** True only when a read is possible (key configured, etc.). */
  available(): boolean;
  /** Plain-words reason when `available()` is false. */
  unavailableReason(): string;
  /**
   * Transfers for an address on one chain, newest first in the
   * fetch window. Throws HistoryProviderError when the chain
   * cannot be read (never silently returns an empty list for an
   * outage — an empty list means "no transfers observed").
   */
  getTransfers(address: string, chainId: string): Promise<HistoryTransfer[]>;
  /**
   * Receipts for at most the 20 most recent transfers given
   * (`HISTORY_RECEIPT_SAMPLE_MAX_PER_CHAIN`). Returns only the
   * receipts that could be read — an empty list means "no gas
   * sample", and the gas detector abstains. Never throws for a
   * transport failure; throws only when the provider is not
   * configured at all.
   */
  getReceiptSample(
    transfers: readonly HistoryTransfer[],
    chainId: string,
  ): Promise<HistoryReceipt[]>;
}

/** Receipts sampled per chain — the gas detector needs a sample,
 *  not the full history, and each receipt is an extra paid call. */
export const HISTORY_RECEIPT_SAMPLE_MAX_PER_CHAIN = 20;

/** Recent window for the spike/gas/bridge features, in days.
 *  Matches the spike detector's default window
 *  (`ACTIVITY_SPIKE_DEFAULT_WINDOW_DAYS` in lib/anomaly.ts) so
 *  the "recent" period means the same thing on both sides. */
export const HISTORY_RECENT_WINDOW_DAYS = ACTIVITY_SPIKE_DEFAULT_WINDOW_DAYS;

// ---------------------------------------------------------------------------
// Known bridge / withdrawal contracts — curated starter set
// ---------------------------------------------------------------------------

/**
 * Known bridge/withdrawal contracts, by chain id. A transfer
 * whose destination is on this list counts as a bridge transfer
 * for the bridge-only detector (lib/anomaly.ts).
 *
 * VERIFIED 2026-12-26 against the protocols' own docs — do not
 * add an address from memory; every entry below was checked
 * against an official source before it was written here:
 *  - Optimism L1StandardBridge (Ethereum): Optimism docs /
 *    superchain registry, 0x99c9…4be1.
 *  - Base L1StandardBridge (Ethereum): docs.base.org
 *    "Base Contracts", 0x3154…2c35. (Note: an earlier draft had
 *    …2c4b — wrong; the docs say …2c35.)
 *  - Arbitrum L1GatewayRouter (Ethereum) + L2GatewayRouter
 *    (Arbitrum One): Arbitrum governance docs / Eco docs.
 *  - Polygon PoS RootChainManager + ERC20/Ether predicates
 *    (Ethereum): docs.polygon.technology.
 *  - Across SpokePool (Ethereum): across-protocol/contracts
 *    deployed-addresses + L2Beat.
 *  - L2StandardBridge predeploy 0x4200…0010 (Optimism + Base):
 *    OP Stack predeploy, same address on every OP Stack chain.
 *
 * Deliberately NOT in the set (yet): third-party bridges
 * (Stargate, Wormhole, cBridge, Hop, Li.Fi, Socket, deBridge).
 * The set is a lower bound — a wallet that bridges through an
 * unlisted contract under-counts its bridge share, and the
 * detector then abstains or does not flag. That fails OPEN
 * (never a false flag from a wrong address), and the set grows
 * by verified additions only. A wrong address in this list would
 * be worse than a missing one: it would flag ordinary transfers
 * as bridge usage.
 *
 * Polygon (PoS) has no entry: its bridge exits run through the
 * Ethereum RootChainManager above, so Polygon-side deposits are
 * already captured on the Ethereum side. Amoy (testnet) has no
 * canonical bridge in the set.
 */
export interface KnownBridgeContract {
  /** Contract address, lowercase. */
  address: string;
  /** Human name, e.g. "Optimism L1StandardBridge". */
  name: string;
}

export const KNOWN_BRIDGE_CONTRACTS: Readonly<
  Record<string, readonly KnownBridgeContract[]>
> = {
  ethereum: [
    { address: "0x99c9fc46df938bd917bd7b4c7cd93d313b519e03", name: "Optimism L1StandardBridge" },
    { address: "0x3154cf16ccdb4c6d922629664174b904d80f2c35", name: "Base L1StandardBridge" },
    { address: "0x72ce9c846789fdb6fc1f34ac4ad25dd9ef7031ef", name: "Arbitrum L1GatewayRouter" },
    { address: "0xa0c68c638235ee32657e8f720a23cec1bfc77c77", name: "Polygon PoS RootChainManager" },
    { address: "0x40ec5b33f54e0e8a33a975908c5ba1c14e5bbdf", name: "Polygon PoS ERC20Predicate" },
    { address: "0x8484ef722627bf18ca5ae6bcf031c23e6e922b30", name: "Polygon PoS EtherPredicate" },
    { address: "0x5c7bcd6e7de5423a257d81b442095a1a6ced35c5", name: "Across SpokePool" },
  ],
  optimism: [
    { address: "0x4200000000000000000000000000000000000010", name: "L2StandardBridge (OP Stack predeploy)" },
  ],
  base: [
    { address: "0x4200000000000000000000000000000000000010", name: "L2StandardBridge (OP Stack predeploy)" },
  ],
  arbitrum: [
    { address: "0x5288c571fd7ad117bea99bf60fe0846c4e84f933", name: "Arbitrum L2GatewayRouter" },
  ],
  polygon: [],
  "polygon-amoy": [],
};

/** Bridge name for a destination address on a chain, or null
 *  when it is not a known bridge contract. Case-insensitive. */
export function knownBridgeName(chainId: string, address: string | null | undefined): string | null {
  if (address === null || address === undefined) return null;
  const wanted = address.trim().toLowerCase();
  if (wanted.length === 0) return null;
  const list = KNOWN_BRIDGE_CONTRACTS[chainId] ?? [];
  for (const entry of list) {
    if (entry.address === wanted) return entry.name;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Derived features — the ONLY thing the shadow ever keeps
// ---------------------------------------------------------------------------

/** Gas-price summary for one period (the gas detector's input). */
export interface GasPeriodStats {
  /** Mean effective gas price (gwei); null when no sampled
   *  receipt in this period carried a price. */
  meanGwei: number | null;
  /** Sampled receipts with a price in this period. */
  txCount: number;
}

/**
 * Derived history features for one wallet. This is the ONLY
 * history-derived object that ever leaves the provider layer:
 * hashes, day counts and gas statistics — never a raw address
 * (except as a SHA-256 hash), never a raw transaction list, never
 * a value. Safe to carry in the shadow experimental return and
 * to summarise in the aggregate log line (counts/booleans only).
 */
export interface DerivedHistoryFeatures {
  /** Provider the history came from, e.g. "alchemy". */
  providerId: string;
  /** Chains read successfully. */
  chainsRead: string[];
  /** Chains that failed to read (partial history — the features
   *  below cover only `chainsRead`). */
  chainsFailed: string[];
  /** Transfers observed across the chains read. */
  transfersSeen: number;
  /**
   * SHA-256 (first 12 hex) of the earliest incoming funder in
   * the fetched window — the funding-source identifier for
   * batch clustering (lib/sybil-cluster.ts). Null when no
   * incoming transfer was observed. The fetched window is
   * bounded per chain (see the Alchemy adapter), so for a very
   * active wallet this is the earliest OBSERVED funder, not
   * necessarily the wallet's first-ever funder — a hint for
   * clustering, never proof of anything.
   */
  firstFunderHash: string | null;
  /** Days since the earliest observed transfer; null when no
   *  transfer was observed. */
  firstActivityDaysAgo: number | null;
  /** Days since the latest observed transfer; null when no
   *  transfer was observed. Feeds score decay (null = no decay). */
  lastActivityDays: number | null;
  /**
   * Days of no activity immediately before the recent window;
   * null when it cannot be measured (no transfer before the
   * window — the wallet is new, or its history is empty). Feeds
   * the activity-spike detector; null abstains, never flags.
   */
  dormantDaysBeforeWindow: number | null;
  /** Transfers inside the recent window (30 days). */
  recentTxCount: number | null;
  /** Transfers in the observed window (bridge-share denominator). */
  bridgeTotalTx: number | null;
  /** Of those, transfers to a known bridge contract. */
  bridgeTxCount: number | null;
  /** Distinct known bridge contracts matched. */
  bridgeContractsMatched: number;
  /** Gas summary for transfers older than the recent window. */
  gasBaseline: GasPeriodStats | null;
  /** Gas summary for transfers inside the recent window. */
  gasRecent: GasPeriodStats | null;
  /** False when no history could be read at all (provider
   *  unavailable, every chain failed, or the address is invalid)
   *  — every feature above is then null/empty and the detectors
   *  abstain exactly as they do today. */
  available: boolean;
  /** Plain-words reason: what was read, or why nothing was. */
  reason: string;
}

function daysAgo(timestampMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - timestampMs) / DAY_MS));
}

function gasStats(receipts: readonly HistoryReceipt[]): GasPeriodStats {
  let sum = 0;
  let count = 0;
  for (const r of receipts) {
    if (r.effectiveGasPriceGwei !== null && Number.isFinite(r.effectiveGasPriceGwei)) {
      sum += r.effectiveGasPriceGwei;
      count++;
    }
  }
  return {
    meanGwei: count === 0 ? null : Math.round((sum / count) * 100) / 100,
    txCount: count,
  };
}

/**
 * Pure: derive the shadow features from fetched transfers +
 * sampled receipts. Deterministic for fixed inputs. No network,
 * no DB, no clock except the `nowMs` the caller supplies.
 *
 * - Transfers are de-duplicated (same hash on one chain counted
 *   once — a self-transfer appears in both the outgoing and the
 *   incoming query) and sorted by time.
 * - First funder = sender of the earliest INCOMING transfer
 *   (a transfer TO the wallet). Outgoing-only wallets have no
 *   funder and report null — they were funded before the window
 *   or never observed receiving.
 * - The recent window is 30 days (`HISTORY_RECENT_WINDOW_DAYS`).
 *   Dormancy is the gap between the last transfer BEFORE the
 *   window and the window start; a wallet whose whole history
 *   sits inside the window has no measurable dormancy (null).
 * - Bridge share is computed over the observed transfers; the
 *   known-bridge set is a lower bound (see above), so the share
 *   under-counts rather than over-counts.
 * - Gas means come ONLY from sampled receipts; a period with no
 *   priced sample reports mean null and the gas detector abstains.
 */
export function deriveHistoryFeatures(
  address: string,
  transfers: readonly HistoryTransfer[],
  receipts: readonly HistoryReceipt[],
  nowMs: number = Date.now(),
): DerivedHistoryFeatures {
  const wallet = address.trim().toLowerCase();
  const seen = new Map<string, HistoryTransfer>();
  for (const t of transfers) {
    const key = `${t.chainId}:${t.hash.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, t);
  }
  const sorted = [...seen.values()].sort((a, b) => a.timestampMs - b.timestampMs);
  const chainsRead = [...new Set(sorted.map((t) => t.chainId))].sort();

  if (sorted.length === 0) {
    return {
      providerId: "",
      chainsRead: [],
      chainsFailed: [],
      transfersSeen: 0,
      firstFunderHash: null,
      firstActivityDaysAgo: null,
      lastActivityDays: null,
      dormantDaysBeforeWindow: null,
      recentTxCount: 0,
      bridgeTotalTx: 0,
      bridgeTxCount: 0,
      bridgeContractsMatched: 0,
      gasBaseline: { meanGwei: null, txCount: 0 },
      gasRecent: { meanGwei: null, txCount: 0 },
      available: true,
      reason: "history read succeeded — no transfers observed for this wallet on the chains read",
    };
  }

  const incoming = sorted.filter((t) => t.to !== null && t.to.toLowerCase() === wallet);
  const firstFunder = incoming.length > 0 ? incoming[0].from : null;
  const windowStartMs = nowMs - HISTORY_RECENT_WINDOW_DAYS * DAY_MS;
  const recent = sorted.filter((t) => t.timestampMs >= windowStartMs);
  const beforeWindow = sorted.filter((t) => t.timestampMs < windowStartMs);
  const lastBefore = beforeWindow.length > 0 ? beforeWindow[beforeWindow.length - 1] : null;
  const dormant =
    lastBefore === null ? null : Math.max(0, Math.floor((windowStartMs - lastBefore.timestampMs) / DAY_MS));

  const bridgeNames = new Set<string>();
  let bridgeCount = 0;
  for (const t of sorted) {
    const name = knownBridgeName(t.chainId, t.to);
    if (name !== null) {
      bridgeCount++;
      bridgeNames.add(name);
    }
  }

  const recentReceipts = receipts.filter(
    (r) => r.timestampMs !== null && r.timestampMs >= windowStartMs,
  );
  const baselineReceipts = receipts.filter(
    (r) => r.timestampMs !== null && r.timestampMs < windowStartMs,
  );

  return {
    providerId: "",
    chainsRead,
    chainsFailed: [],
    transfersSeen: sorted.length,
    firstFunderHash: firstFunder === null ? null : hashIdentifier(firstFunder),
    firstActivityDaysAgo: daysAgo(sorted[0].timestampMs, nowMs),
    lastActivityDays: daysAgo(sorted[sorted.length - 1].timestampMs, nowMs),
    dormantDaysBeforeWindow: dormant,
    recentTxCount: recent.length,
    bridgeTotalTx: sorted.length,
    bridgeTxCount: bridgeCount,
    bridgeContractsMatched: bridgeNames.size,
    gasBaseline: gasStats(baselineReceipts),
    gasRecent: gasStats(recentReceipts),
    available: true,
    reason:
      `${sorted.length} transfers observed on ${chainsRead.length} chain(s) ` +
      `(${incoming.length} incoming); first activity ${daysAgo(sorted[0].timestampMs, nowMs)} days ago, ` +
      `last activity ${daysAgo(sorted[sorted.length - 1].timestampMs, nowMs)} days ago`,
  };
}

/** Features object for the unavailable case — every feature null/
 *  empty, `available` false. Callers that receive this abstain
 *  exactly as they do today (no history source). */
export function unavailableHistoryFeatures(providerId: string, reason: string): DerivedHistoryFeatures {
  return {
    providerId,
    chainsRead: [],
    chainsFailed: [],
    transfersSeen: 0,
    firstFunderHash: null,
    firstActivityDaysAgo: null,
    lastActivityDays: null,
    dormantDaysBeforeWindow: null,
    recentTxCount: null,
    bridgeTotalTx: null,
    bridgeTxCount: null,
    bridgeContractsMatched: 0,
    gasBaseline: null,
    gasRecent: null,
    available: false,
    reason,
  };
}

/**
 * Build the trust-engine experimental input from derived
 * features. Pure. Anything the features cannot supply is omitted
 * (the detector abstains) — never guessed. The derived features
 * themselves ride along as `history` so the shadow experimental
 * return carries ONLY derived features, never raw transfers.
 *
 * - Activity spike: dormant gap + recent count (+ wallet age
 *   context when the caller has it).
 * - Gas pattern: only when BOTH periods have a priced sample —
 *   one-sided gas data cannot show a change.
 * - Bridge usage: only when transfers were observed.
 * - Decay: last-activity days (null = no decay, as today).
 * - Cluster: NOT filled — clustering needs a batch of wallets
 *   (lib/sybil-cluster.ts); a single wallet's first funder is a
 *   batch input for later, not a cluster flag on its own.
 */
export function historyFeaturesToExperimentalInput(
  features: DerivedHistoryFeatures,
  opts: {
    scoreUpdatedAt?: Date | string | null;
    walletAgeDays?: number | null;
  } = {},
): TrustEngineExperimentalInput {
  if (!features.available) return {};
  const input: TrustEngineExperimentalInput = {
    history: features,
    daysSinceLastActivity: features.lastActivityDays,
    scoreUpdatedAt: opts.scoreUpdatedAt ?? null,
  };
  input.anomaly = {
    activitySpike: {
      dormantDaysBeforeWindow: features.dormantDaysBeforeWindow,
      recentTxCount: features.recentTxCount,
      walletAgeDays: opts.walletAgeDays ?? null,
    },
  };
  if (
    features.gasBaseline !== null &&
    features.gasBaseline.meanGwei !== null &&
    features.gasRecent !== null &&
    features.gasRecent.meanGwei !== null
  ) {
    input.anomaly.gasPattern = {
      baseline: { meanGwei: features.gasBaseline.meanGwei, txCount: features.gasBaseline.txCount },
      recent: { meanGwei: features.gasRecent.meanGwei, txCount: features.gasRecent.txCount },
    };
  }
  if (features.transfersSeen > 0 && features.bridgeTotalTx !== null && features.bridgeTxCount !== null) {
    input.anomaly.bridgeUsage = {
      totalTxCount: features.bridgeTotalTx,
      bridgeTxCount: features.bridgeTxCount,
      knownBridgeContractsMatched: features.bridgeContractsMatched,
    };
  }
  return input;
}

/**
 * Fetch history for one wallet across every chain the provider
 * reads, and derive the features. Never throws: a provider that
 * is unavailable returns the unavailable features; a chain that
 * fails is recorded in `chainsFailed` and skipped; an invalid
 * address returns unavailable. `available` is true when at least
 * one chain was read — even when the wallet has zero transfers
 * (an empty history is a successful read, not an outage).
 *
 * The caller races this against its own budget (see
 * lib/trust-shadow.ts) — a slow provider degrades to "unknown",
 * never to a blocked verification.
 */
export async function fetchHistoryFeatures(
  provider: HistoryProvider,
  address: string,
  opts: { nowMs?: number } = {},
): Promise<DerivedHistoryFeatures> {
  const nowMs = opts.nowMs ?? Date.now();
  if (!provider.available()) {
    return unavailableHistoryFeatures(provider.id, provider.unavailableReason());
  }
  if (!isAddress(address)) {
    return unavailableHistoryFeatures(provider.id, "history unavailable — invalid wallet address");
  }
  const wallet = address.trim().toLowerCase();
  const allTransfers: HistoryTransfer[] = [];
  const allReceipts: HistoryReceipt[] = [];
  const chainsRead: string[] = [];
  const chainsFailed: string[] = [];
  for (const chainId of provider.chainIds) {
    try {
      const transfers = await provider.getTransfers(wallet, chainId);
      chainsRead.push(chainId);
      allTransfers.push(...transfers);
      if (transfers.length > 0) {
        const receipts = await provider.getReceiptSample(transfers, chainId);
        allReceipts.push(...receipts);
      }
    } catch {
      // One chain failing must not lose the others: record it and
      // move on. The features cover only the chains read.
      chainsFailed.push(chainId);
    }
  }
  if (chainsRead.length === 0) {
    return {
      ...unavailableHistoryFeatures(provider.id, "history unavailable — every chain failed to read"),
      chainsFailed,
    };
  }
  const features = deriveHistoryFeatures(wallet, allTransfers, allReceipts, nowMs);
  return {
    ...features,
    providerId: provider.id,
    chainsRead,
    chainsFailed,
    reason:
      chainsFailed.length === 0
        ? features.reason
        : `${features.reason}; ${chainsFailed.length} chain(s) failed to read (${chainsFailed.join(", ")}) — features cover the chains read only`,
  };
}
