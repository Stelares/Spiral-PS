import { isAddress, normalizeAddress } from "../address";
import {
  HISTORY_RECEIPT_SAMPLE_MAX_PER_CHAIN,
  HistoryProviderError,
  type HistoryProvider,
  type HistoryReceipt,
  type HistoryTransfer,
} from "../history-provider";

/**
 * Alchemy history adapter (Phase 7).
 *
 * Reads transaction history through Alchemy's JSON-RPC endpoints:
 *  - Transfers: `alchemy_getAssetTransfers` (paginated, newest
 *    first) — from/to/value/timestamp per transfer. The Transfers
 *    API does NOT return gas: gas comes from a sampled
 *    `eth_getTransactionReceipt` read (see below).
 *  - Gas: one batched `eth_getTransactionReceipt` JSON-RPC call
 *    for the 20 most recent transfers per chain
 *    (`HISTORY_RECEIPT_SAMPLE_MAX_PER_CHAIN`). The gas-pattern
 *    detector only needs a sample; a missing sample abstains.
 *
 * Key handling (deliberate):
 *  - The key comes ONLY from the `SPIRALID_ALCHEMY_API_KEY`
 *    environment variable (or an explicit `apiKey` option, used
 *    by tests with a fake value). It is never logged, never
 *    printed, never stored, and never appears in an error message
 *    — errors name the chain and the HTTP status only, never the
 *    request URL (the key rides in the URL path, by Alchemy's
 *    design).
 *  - When the key is absent, `available()` is false and no fetch
 *    is ever attempted: every history-derived signal abstains
 *    exactly as it does today. There is no fallback key, no
 *    demo key, no test key in this file.
 *
 * Endpoints are Alchemy's per-chain JSON-RPC subdomains
 * (`<network>.g.alchemy.com/v2/<key>`), one per score chain
 * (lib/score.ts). Amoy is `polygon-amoy.g.alchemy.com`.
 *
 * Cost control (free tier: 30M CU/month, no card — research
 * 2026-12-26): transfers are fetched newest-first, at most 2
 * pages of 1000 per direction per chain, and receipts only for
 * the 20 most recent transfers per chain. A wallet with a huge
 * history is truncated to the newest window — the derived
 * features document that the first funder is then the earliest
 * OBSERVED funder, not necessarily the first-ever one.
 */

export const ALCHEMY_API_KEY_ENV = "SPIRALID_ALCHEMY_API_KEY";

/** Per-chain Alchemy JSON-RPC base URLs (key appended as path). */
export const ALCHEMY_CHAIN_ENDPOINTS: Readonly<Record<string, string>> = {
  ethereum: "https://eth-mainnet.g.alchemy.com/v2",
  polygon: "https://polygon-mainnet.g.alchemy.com/v2",
  base: "https://base-mainnet.g.alchemy.com/v2",
  arbitrum: "https://arb-mainnet.g.alchemy.com/v2",
  optimism: "https://opt-mainnet.g.alchemy.com/v2",
  "polygon-amoy": "https://polygon-amoy.g.alchemy.com/v2",
};

/** Chain ids this adapter reads, in score order. */
export const ALCHEMY_HISTORY_CHAIN_IDS: readonly string[] = [
  "ethereum",
  "polygon",
  "base",
  "arbitrum",
  "optimism",
  "polygon-amoy",
];

/** Transfers API categories: native + internal + ERC-20. NFT
 *  transfers (erc721/erc1155) are excluded — funding a wallet
 *  with an NFT is not a funding-source signal for the score. */
const ALCHEMY_TRANSFER_CATEGORIES = ["external", "internal", "erc20"] as const;
/** Max transfers per page (Alchemy's page size, hex). */
const ALCHEMY_TRANSFERS_MAX_COUNT = "0x3e8";
/** Pages fetched per direction per chain (2 × 1000 = 2000 per
 *  direction, 4000 per chain worst case). */
const ALCHEMY_MAX_PAGES_PER_DIRECTION = 2;
/** Per-request timeout — the shadow caller also races the whole
 *  fetch against its own budget, so a hung request degrades to
 *  "unknown" instead of blocking a verification. */
const ALCHEMY_REQUEST_TIMEOUT_MS = 10_000;

type AlchemyFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface AlchemyTransfersResult {
  transfers?: unknown;
  pageKey?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hexToNumber(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const n = Number.parseInt(value, 16);
  return Number.isFinite(n) ? n : null;
}

/** Wei (hex) → gwei, via BigInt so large values stay exact. */
function weiHexToGwei(value: unknown): number | null {
  if (typeof value !== "string") return null;
  try {
    const wei = BigInt(value);
    return Number(wei) / 1e9;
  } catch {
    return null;
  }
}

/**
 * Build an Alchemy history provider. `apiKey` defaults to the
 * `SPIRALID_ALCHEMY_API_KEY` env var; `fetchImpl` defaults to
 * the global fetch (tests inject a fixture stub — no network,
 * no real key). The key is held in memory only, for building
 * request URLs; it is never logged or returned anywhere.
 */
export function createAlchemyHistoryProvider(
  opts: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): HistoryProvider {
  const apiKey = opts.apiKey || process.env[ALCHEMY_API_KEY_ENV] || "";
  const fetchImpl = (opts.fetchImpl ?? fetch) as unknown as AlchemyFetch;

  async function rpc<T>(chainId: string, payload: unknown): Promise<T> {
    const endpoint = ALCHEMY_CHAIN_ENDPOINTS[chainId];
    if (endpoint === undefined) {
      throw new HistoryProviderError("alchemy", `unknown chain for Alchemy history: ${chainId}`, chainId);
    }
    // The key rides in the URL path (Alchemy's design). It must
    // never appear in a log or an error — errors below name only
    // the chain and the HTTP status.
    const url = `${endpoint}/${apiKey}`;
    let res: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(ALCHEMY_REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new HistoryProviderError(
        "alchemy",
        `Alchemy history request failed (network error) for chain ${chainId}`,
        chainId,
      );
    }
    if (!res.ok) {
      throw new HistoryProviderError(
        "alchemy",
        `Alchemy history request failed (HTTP ${res.status}) for chain ${chainId}`,
        chainId,
      );
    }
    const body = await res.json().catch(() => null);
    // A batched call (receipt sample) answers with an array —
    // return it as-is. A single call answers with an object
    // carrying `result` (or `error`, which fails loudly).
    if (Array.isArray(body)) return body as unknown as T;
    if (!isRecord(body)) {
      throw new HistoryProviderError(
        "alchemy",
        `Alchemy history request failed (bad response) for chain ${chainId}`,
        chainId,
      );
    }
    const rpcError: unknown = body.error;
    if (rpcError !== undefined) {
      const code =
        isRecord(rpcError) && rpcError.code !== undefined ? String(rpcError.code) : "";
      throw new HistoryProviderError(
        "alchemy",
        `Alchemy history request failed (RPC error${code ? ` ${code}` : ""}) for chain ${chainId}`,
        chainId,
      );
    }
    return body.result as T;
  }

  function normalizeTransfer(raw: unknown, chainId: string): HistoryTransfer | null {
    if (!isRecord(raw)) return null;
    const hash = typeof raw.hash === "string" ? raw.hash.toLowerCase() : null;
    const from = typeof raw.from === "string" ? raw.from.toLowerCase() : null;
    const blockNumber = hexToNumber(raw.blockNum);
    const timestampMs =
      isRecord(raw.metadata) && typeof raw.metadata.blockTimestamp === "string"
        ? Date.parse(raw.metadata.blockTimestamp)
        : NaN;
    // A transfer without a hash, a sender, a block number or a
    // parseable timestamp cannot feed a time-based feature — drop
    // it rather than guessing its place in history.
    if (hash === null || from === null || blockNumber === null || !Number.isFinite(timestampMs)) {
      return null;
    }
    return {
      hash,
      from,
      to: typeof raw.to === "string" ? raw.to.toLowerCase() : null,
      value: String(raw.value ?? "0"),
      timestampMs,
      blockNumber,
      chainId,
      category: typeof raw.category === "string" ? raw.category : "unknown",
    };
  }

  async function fetchDirection(
    address: string,
    chainId: string,
    direction: "from" | "to",
  ): Promise<HistoryTransfer[]> {
    const out: HistoryTransfer[] = [];
    let pageKey: string | undefined;
    for (let page = 0; page < ALCHEMY_MAX_PAGES_PER_DIRECTION; page++) {
      const params: Record<string, unknown> = {
        fromBlock: "0x0",
        toBlock: "latest",
        category: [...ALCHEMY_TRANSFER_CATEGORIES],
        withMetadata: true,
        excludeZeroValue: false,
        maxCount: ALCHEMY_TRANSFERS_MAX_COUNT,
        order: "desc",
      };
      if (direction === "from") params.fromAddress = address;
      else params.toAddress = address;
      if (pageKey !== undefined) params.pageKey = pageKey;
      const result = await rpc<AlchemyTransfersResult>(chainId, {
        jsonrpc: "2.0",
        id: 1,
        method: "alchemy_getAssetTransfers",
        params: [params],
      });
      const rawList = Array.isArray(result.transfers) ? result.transfers : [];
      for (const raw of rawList) {
        const t = normalizeTransfer(raw, chainId);
        if (t !== null) out.push(t);
      }
      pageKey = typeof result.pageKey === "string" ? result.pageKey : undefined;
      if (pageKey === undefined) break;
    }
    return out;
  }

  const provider: HistoryProvider = {
    id: "alchemy",
    chainIds: ALCHEMY_HISTORY_CHAIN_IDS,

    available(): boolean {
      return apiKey.length > 0;
    },

    unavailableReason(): string {
      return (
        "Alchemy history is unavailable — no API key is configured " +
        `(set ${ALCHEMY_API_KEY_ENV}); all history-derived signals abstain, as today`
      );
    },

    async getTransfers(address: string, chainId: string): Promise<HistoryTransfer[]> {
      if (!provider.available()) {
        throw new HistoryProviderError(
          "alchemy",
          `Alchemy history is not configured (${ALCHEMY_API_KEY_ENV} is not set)`,
          chainId,
        );
      }
      if (!isAddress(address)) {
        throw new HistoryProviderError("alchemy", "invalid wallet address", chainId);
      }
      if (ALCHEMY_CHAIN_ENDPOINTS[chainId] === undefined) {
        throw new HistoryProviderError("alchemy", `unknown chain for Alchemy history: ${chainId}`, chainId);
      }
      const wallet = normalizeAddress(address);
      // Two queries per chain: outgoing (fromAddress) and
      // incoming (toAddress). Alchemy has no "either direction"
      // filter — one call with both set would mean from==to==X.
      const [outgoing, incoming] = await Promise.all([
        fetchDirection(wallet, chainId, "from"),
        fetchDirection(wallet, chainId, "to"),
      ]);
      // De-duplicate: a self-transfer (from == to == wallet)
      // appears in both queries. Newest first (derivation sorts
      // ascending itself, but the contract is newest first).
      const seen = new Set<string>();
      const merged: HistoryTransfer[] = [];
      for (const t of [...outgoing, ...incoming]) {
        if (!seen.has(t.hash)) {
          seen.add(t.hash);
          merged.push(t);
        }
      }
      merged.sort((a, b) => b.timestampMs - a.timestampMs);
      return merged;
    },

    async getReceiptSample(
      transfers: readonly HistoryTransfer[],
      chainId: string,
    ): Promise<HistoryReceipt[]> {
      if (!provider.available()) {
        throw new HistoryProviderError(
          "alchemy",
          `Alchemy history is not configured (${ALCHEMY_API_KEY_ENV} is not set)`,
          chainId,
        );
      }
      if (ALCHEMY_CHAIN_ENDPOINTS[chainId] === undefined) {
        throw new HistoryProviderError("alchemy", `unknown chain for Alchemy history: ${chainId}`, chainId);
      }
      // The 20 most recent transfers on this chain — the gas
      // detector needs a sample, not the full history.
      const sampled = [...transfers]
        .sort((a, b) => b.timestampMs - a.timestampMs)
        .slice(0, HISTORY_RECEIPT_SAMPLE_MAX_PER_CHAIN);
      if (sampled.length === 0) return [];
      const byHash = new Map(sampled.map((t) => [t.hash, t]));
      // One batched JSON-RPC call (array payload) instead of 20
      // round trips. A failed batch is NOT fatal: the gas sample
      // is unavailable and the gas detector abstains — the
      // transfers themselves are still usable.
      let results: unknown;
      try {
        results = await rpc<unknown>(chainId, sampled.map((t, i) => ({
          jsonrpc: "2.0",
          id: i + 1,
          method: "eth_getTransactionReceipt",
          params: [t.hash],
        })));
      } catch {
        return [];
      }
      if (!Array.isArray(results)) return [];
      const receipts: HistoryReceipt[] = [];
      for (const entry of results) {
        if (!isRecord(entry) || !isRecord(entry.result)) continue;
        const receipt = entry.result as Record<string, unknown>;
        const hash = typeof receipt.transactionHash === "string" ? receipt.transactionHash.toLowerCase() : null;
        if (hash === null || !byHash.has(hash)) continue;
        receipts.push({
          hash,
          gasUsed: hexToNumber(receipt.gasUsed),
          effectiveGasPriceGwei: weiHexToGwei(receipt.effectiveGasPrice),
          timestampMs: byHash.get(hash)?.timestampMs ?? null,
        });
      }
      return receipts;
    },
  };

  return provider;
}
