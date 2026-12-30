/**
 * Solana chain adapter — SHADOW ONLY (Phase 8, 2026-12-27).
 *
 * The adapter is still NOT live for scoring:
 *
 * - `live` is false and `cap` / `scale` are null (not calibrated —
 *   the cap is Dev's call; docs/decision-solana.md suggests 18).
 * - `fetchSignal` still throws ChainAdapterUnavailableError: there
 *   is no live Solana RPC scoring and no Solana points anywhere
 *   in the live path. The adapter is NOT in `chainAdapterRegistry`
 *   (lib/score.ts) and `solanaScoreContribution` is still 0.
 *
 * What changed in Phase 8 is the SHADOW read: `fetchSolanaShadowSignal`
 * reads a real Solana signal through Alchemy's Solana JSON-RPC
 * (`solana-mainnet.g.alchemy.com/v2/<key>`, the SAME key as the EVM
 * history provider — `SPIRALID_ALCHEMY_API_KEY`, already in Vercel
 * Production + Preview; no new vendor, no new key, no new cost).
 * The read follows the same discipline as lib/history/alchemy.ts:
 * the key comes only from the env var (or an explicit test option),
 * is never logged, never printed, never stored, and never appears
 * in an error message — errors name the method only, never the
 * request URL (the key rides in the URL path, by Alchemy's design).
 * When the key is absent the shadow read is unavailable and the
 * observation degrades to "not observed", exactly as the EVM
 * history signals abstain today.
 *
 * The signal is 2–3 calls (decision memo §1–2: 90 CU budget):
 *  - `getBalance` (10 CU) — address exists / holds lamports.
 *  - `getSignaturesForAddress`, limit 1000 (40 CU) — signature
 *    count (newest page; a very active address is truncated to
 *    the newest 1000, same window discipline as the EVM history
 *    adapter) and the oldest signature's `blockTime` for wallet
 *    age (Solana has no nonce; age comes from first activity).
 *  - `getTransaction` on the oldest signature (40 CU) — ONLY
 *    when that signature's `blockTime` is null; otherwise the
 *    age comes from the signature list and the call is skipped.
 *
 * The shadow signal feeds ONLY `solanaShadowObservation`, which
 * the shadow recorder (lib/trust-shadow.ts) stores as aggregate
 * numbers in `v2_trust_shadow` and logs on the aggregate console
 * line. The Solana ADDRESS itself is never stored, never logged,
 * and never leaves the shadow call. The observation carries a
 * `shadowPoints` what-if (what the signal WOULD score at the
 * memo's suggested cap 18) so shadow scores can be compared
 * against EVM scores before any point counts live — the same
 * discipline as the Alchemy shadow rollout of 2026-12-26. That
 * what-if is labelled shadow everywhere it appears; it is never
 * fed into the live score, the seal, eligibility, or a Discord
 * role.
 */
import {
  ChainAdapterUnavailableError,
  type ChainAdapter,
  type RawSignal,
} from "../chain-adapter";
import { ALCHEMY_API_KEY_ENV } from "../history/alchemy";

/** Why Solana scoring is unavailable. Shared by the throw and the tests. */
export const SOLANA_NOT_LIVE_MESSAGE =
  "Solana adapter is not live: no live RPC scoring configured " +
  "(no Solana endpoint, no calibrated cap/scale). " +
  "Solana contributes 0 points to the live humanity score.";

/** Alchemy Solana mainnet JSON-RPC base (key appended as path). */
export const SOLANA_ALCHEMY_ENDPOINT = "https://solana-mainnet.g.alchemy.com/v2";

/** Signatures read per shadow check (newest page, `getSignaturesForAddress` limit). */
export const SOLANA_SHADOW_SIGNATURE_LIMIT = 1000;

/**
 * Suggested shadow cap/scale (docs/decision-solana.md §Recommendation
 * item 1): 18, same as Arbitrum/Optimism, so Solana alone can never
 * reach the 50-point seal bar. SUGGESTED ONLY — Dev's call, NOT a
 * live parameter: the adapter's `cap`/`scale` stay null and the
 * live score never reads these. They exist so the shadow what-if
 * (`solanaShadowPoints`) is computed at the calibration the memo
 * proposes, in exactly one place.
 */
export const SOLANA_SHADOW_CAP_SUGGESTED = 18;
export const SOLANA_SHADOW_SCALE_SUGGESTED = 25;

/** Solana adapter skeleton. `live: false`, `cap`/`scale: null`. */
export const solanaAdapter: ChainAdapter = {
  id: "solana",
  label: "Solana",
  family: "solana",
  testnet: false,
  cap: null,
  scale: null,
  live: false,

  fetchSignal(): Promise<RawSignal> {
    return Promise.reject(
      new ChainAdapterUnavailableError("solana", SOLANA_NOT_LIVE_MESSAGE),
    );
  },

  /**
   * Synthetic signal for tests only: a moderately active Solana
   * address. Live scoring never calls this.
   */
  testStub(): RawSignal {
    return { txCount: 42, hasBalance: true };
  },
};

/**
 * Points a Solana signal would contribute to the live score.
 * Always 0 while the adapter is not live — kept as a function (rather
 * than a constant) so the call site does not need to special-case it
 * when the adapter goes live.
 */
export function solanaScoreContribution(signal: RawSignal): number {
  void signal;
  return 0;
}

// ---------------------------------------------------------------------------
// Solana address validation (base58, 32 bytes) — no new dependency.
// ---------------------------------------------------------------------------

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Decode a base58 string to bytes, or null when it is not valid
 * base58. Leading "1"s decode to leading zero bytes.
 */
function decodeBase58(value: string): Uint8Array | null {
  let leadingOnes = 0;
  while (leadingOnes < value.length && value[leadingOnes] === "1") leadingOnes++;
  const bytes: number[] = []; // little-endian
  for (let i = leadingOnes; i < value.length; i++) {
    const digit = BASE58_ALPHABET.indexOf(value[i]);
    if (digit < 0) return null;
    let carry = digit;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(leadingOnes + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[leadingOnes + i] = bytes[bytes.length - 1 - i];
  }
  return out;
}

/**
 * True when `value` is a syntactically valid Solana address:
 * base58, 32–44 chars, decoding to exactly 32 bytes (an Ed25519
 * public key). This is format validation only — an address that
 * passes here may still not exist on chain; the RPC is the
 * authority on existence (a missing account reads as balance 0
 * with no signatures, never as an error).
 */
export function isSolanaAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  const decoded = decodeBase58(value);
  return decoded !== null && decoded.length === 32;
}

// ---------------------------------------------------------------------------
// Shadow-only read via Alchemy Solana JSON-RPC.
// ---------------------------------------------------------------------------

/** Thrown by `fetchSolanaShadowSignal` when the shadow read cannot
 *  run or fails. The message names the method/reason only — never
 *  the key, the URL, or the address. Callers treat this as "Solana
 *  shadow not observed", never as "no activity". */
export class SolanaShadowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SolanaShadowError";
  }
}

/** Raw on-chain activity signal for one Solana address (shadow only). */
export interface SolanaShadowSignal {
  /** Signatures observed in the newest page (max 1000). */
  txCount: number;
  /** Whether the address holds any lamports. */
  hasBalance: boolean;
  /** Days since the oldest observed signature; null when the
   *  address has no signatures or the oldest block time is
   *  unreadable. */
  walletAgeDays: number | null;
}

type SolanaFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const SOLANA_REQUEST_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Read the shadow signal for one Solana address through Alchemy.
 * `apiKey` defaults to `SPIRALID_ALCHEMY_API_KEY`; `fetchImpl`
 * defaults to the global fetch (tests inject a fixture stub — no
 * network, no real key). Throws SolanaShadowError when the address
 * is invalid, no key is configured, or any RPC call fails — the
 * caller degrades to "not observed". Never logs, never returns,
 * and never puts in an error the key, the URL, or the address.
 */
export async function fetchSolanaShadowSignal(
  address: string,
  opts: { apiKey?: string; fetchImpl?: typeof fetch; nowMs?: number } = {},
): Promise<SolanaShadowSignal> {
  if (!isSolanaAddress(address)) {
    throw new SolanaShadowError("Solana shadow read failed (invalid Solana address)");
  }
  const apiKey = opts.apiKey || process.env[ALCHEMY_API_KEY_ENV] || "";
  if (apiKey.length === 0) {
    throw new SolanaShadowError(
      `Solana shadow read unavailable — no API key is configured (set ${ALCHEMY_API_KEY_ENV})`,
    );
  }
  const fetchImpl = (opts.fetchImpl ?? fetch) as unknown as SolanaFetch;
  const nowMs = opts.nowMs ?? Date.now();

  async function rpc<T>(method: string, params: unknown[]): Promise<T> {
    // The key rides in the URL path (Alchemy's design). It must
    // never appear in a log or an error — errors below name only
    // the method.
    const url = `${SOLANA_ALCHEMY_ENDPOINT}/${apiKey}`;
    let res: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(SOLANA_REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new SolanaShadowError(`Solana shadow read failed (network error) for ${method}`);
    }
    if (!res.ok) {
      throw new SolanaShadowError(`Solana shadow read failed (HTTP ${res.status}) for ${method}`);
    }
    const body = await res.json().catch(() => null);
    if (!isRecord(body)) {
      throw new SolanaShadowError(`Solana shadow read failed (bad response) for ${method}`);
    }
    if (body.error !== undefined) {
      throw new SolanaShadowError(`Solana shadow read failed (RPC error) for ${method}`);
    }
    return body.result as T;
  }

  // 1. Balance (10 CU): `{ value: lamports }`.
  const balance = await rpc<{ value?: unknown }>("getBalance", [address]);
  const lamports = typeof balance.value === "number" ? balance.value : 0;

  // 2. Signatures (40 CU), newest first, at most 1000. The oldest
  //    entry in the page carries its `blockTime` (seconds since
  //    epoch) — the wallet-age source; a missing blockTime falls
  //    through to step 3.
  const signatures = await rpc<unknown>("getSignaturesForAddress", [
    address,
    { limit: SOLANA_SHADOW_SIGNATURE_LIMIT },
  ]);
  const sigList = Array.isArray(signatures) ? signatures : [];
  const txCount = sigList.length;
  let oldestBlockTime: number | null = null;
  if (sigList.length > 0) {
    const oldest = sigList[sigList.length - 1];
    if (isRecord(oldest) && typeof oldest.blockTime === "number") {
      oldestBlockTime = oldest.blockTime;
    }
  }

  // 3. Oldest transaction (40 CU) — ONLY when the signature list
  //    did not carry the oldest block time. `getTransaction` may
  //    return null for an unreadable signature; that degrades to
  //    unknown age, never to an error.
  if (oldestBlockTime === null && sigList.length > 0) {
    const oldest = sigList[sigList.length - 1];
    if (isRecord(oldest) && typeof oldest.signature === "string") {
      try {
        const tx = await rpc<Record<string, unknown> | null>("getTransaction", [
          oldest.signature,
          { maxSupportedTransactionVersion: 0 },
        ]);
        if (isRecord(tx) && typeof tx.blockTime === "number") {
          oldestBlockTime = tx.blockTime;
        }
      } catch {
        // Age stays unknown — the balance/signature signal is
        // still usable, and the shadow never fails a verify.
      }
    }
  }

  const walletAgeDays =
    oldestBlockTime === null
      ? null
      : Math.max(0, Math.floor((nowMs / 1000 - oldestBlockTime) / 86_400));

  return { txCount, hasBalance: lamports > 0, walletAgeDays };
}

/**
 * What-if points for a shadow signal at the memo's suggested cap
 * 18 / scale 25 — the same diminishing-returns formula as the live
 * EVM chains. Pure. SHADOW ONLY: the result is stored/logged as
 * `shadowPoints` and is never fed into the live score. Capped at
 * 18 by construction, so Solana alone can never reach the 50-point
 * seal bar even at the suggested calibration.
 */
export function solanaShadowPoints(signal: SolanaShadowSignal): number {
  return (
    Math.round(
      SOLANA_SHADOW_CAP_SUGGESTED *
        (1 - Math.exp(-signal.txCount / SOLANA_SHADOW_SCALE_SUGGESTED)) *
        10,
    ) / 10
  );
}

// ---------------------------------------------------------------------------
// Shadow observation (Phase 6 shape, extended in Phase 8).
// ---------------------------------------------------------------------------

/**
 * Shadow observation for Solana. Pure: the adapter is not live, so
 * `live` is always false and `points` is always 0 — the live score
 * never reads this. `observed` is true only when a real shadow
 * read produced the observation; the numeric fields are null when
 * nothing was observed. `shadowPoints` is the what-if at the
 * suggested cap 18 (null when unobserved) — a calibration number,
 * never a live contribution.
 */
export interface SolanaShadowObservation {
  adapterId: "solana";
  /** Always false — the adapter is not live. */
  live: false;
  /** Always 0 — Solana contributes nothing to the live score. */
  points: 0;
  reason: string;
  /** True when a real shadow read produced this observation. */
  observed: boolean;
  /** Signatures observed; null when not observed. */
  txCount: number | null;
  /** Whether the address holds lamports; null when not observed. */
  hasBalance: boolean | null;
  /** Days since the oldest observed signature; null when unknown/not observed. */
  walletAgeDays: number | null;
  /** What-if points at the suggested cap 18; null when not observed. */
  shadowPoints: number | null;
}

/**
 * Build the observation. With no signal (the default) this is
 * exactly the Phase 6 shape: "not live, 0 points", unobserved.
 * With a signal it carries the observed numbers and the what-if —
 * still `live: false`, `points: 0`.
 */
export function solanaShadowObservation(
  signal?: SolanaShadowSignal,
  reasonOverride?: string,
): SolanaShadowObservation {
  if (signal === undefined) {
    return {
      adapterId: "solana",
      live: false,
      points: 0,
      reason: reasonOverride ?? SOLANA_NOT_LIVE_MESSAGE,
      observed: false,
      txCount: null,
      hasBalance: null,
      walletAgeDays: null,
      shadowPoints: null,
    };
  }
  return {
    adapterId: "solana",
    live: false,
    points: 0,
    reason:
      reasonOverride ??
      `Solana shadow read observed ${signal.txCount} signature(s); 0 live points (shadow only)`,
    observed: true,
    txCount: signal.txCount,
    hasBalance: signal.hasBalance,
    walletAgeDays: signal.walletAgeDays,
    shadowPoints: solanaShadowPoints(signal),
  };
}
