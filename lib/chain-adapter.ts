/**
 * Chain adapter contract (Phase 4).
 *
 * The humanity score used to read EVM chains directly out of
 * lib/score.ts. It now reads through this interface: every chain that
 * can contribute activity signals implements `ChainAdapter`, and the
 * scoring engine only ever sees adapters. Adding a chain means adding
 * one adapter — no change to the scoring formula, the seal bar, or the
 * API contract.
 *
 * This file is pure interface + a tiny in-memory registry. It makes no
 * network calls and imports no RPC client: each adapter owns its own
 * transport. An adapter whose `live` flag is false contributes nothing
 * to live scoring — its `fetchSignal` must fail loudly (see
 * ChainAdapterUnavailableError) instead of returning zeros that look
 * like "no activity".
 */

/** Raw on-chain activity signal for one address on one chain. */
export interface RawSignal {
  /** Transactions sent from the address (nonce); null when unreachable. */
  txCount: number | null;
  /** Whether the address holds any native balance; null when unreachable. */
  hasBalance: boolean | null;
  /**
   * Short machine-readable reason the read failed, when txCount is
   * null — "timeout" when the RPC did not answer in time, otherwise
   * "unreachable". Never a raw error message (those can carry RPC
   * URLs). Lets the UI say WHY a network is unavailable instead of
   * just "unavailable". Absent means "no failure recorded".
   */
  error?: "timeout" | "unreachable" | null;
}

/** Chain family. New families extend this union; "other" is the fallback. */
export type ChainFamily = "evm" | "solana" | "bitcoin" | "other";

/**
 * One chain's read path for the humanity score.
 *
 * `cap` / `scale` are the diminishing-returns parameters of the
 * activity formula (`cap * (1 - exp(-txCount / scale))`). They are
 * `null` while a chain is not calibrated / not live — a null cap means
 * "contributes zero points", never "use a default".
 */
export interface ChainAdapter {
  /** Stable id, e.g. "ethereum", "solana". Matches the breakdown key. */
  id: string;
  /** Human-readable label, e.g. "Ethereum", "Solana". */
  label: string;
  family: ChainFamily;
  /** True for testnets (small caps; never enough for the seal alone). */
  testnet: boolean;
  /** Activity point cap for this chain; null when not calibrated/live. */
  cap: number | null;
  /** Diminishing-returns scale; null when not calibrated/live. */
  scale: number | null;
  /**
   * True only when `fetchSignal` reads a live RPC and the points it
   * earns count toward the live score. False adapters are excluded
   * from live scoring entirely.
   */
  live: boolean;
  /**
   * Read the raw activity signal for an address. Must resolve to
   * `{ txCount: null, hasBalance: null }` when the chain is
   * unreachable, and must throw ChainAdapterUnavailableError when the
   * adapter is not live at all (never silently return zeros).
   */
  fetchSignal(address: string): Promise<RawSignal>;
  /**
   * Optional synthetic signal for tests only. Live scoring never
   * calls this; it exists so a not-live adapter can still be
   * exercised by unit tests without a real RPC.
   */
  testStub?(address: string): RawSignal;
}

/**
 * Thrown by `fetchSignal` when an adapter has no live read path.
 * Callers treat this as "chain unavailable", never as "no activity".
 */
export class ChainAdapterUnavailableError extends Error {
  readonly adapterId: string;

  constructor(adapterId: string, message: string) {
    super(message);
    this.name = "ChainAdapterUnavailableError";
    this.adapterId = adapterId;
  }
}

export interface ChainAdapterRegistry {
  /** All registered adapters, in registration order. */
  list(): ChainAdapter[];
  /** Adapter ids, in registration order. */
  ids(): string[];
  /** Adapter by id, or undefined when not registered. */
  get(id: string): ChainAdapter | undefined;
  /** True when an adapter with this id is registered. */
  has(id: string): boolean;
  /** Only the adapters whose `live` flag is true. */
  live(): ChainAdapter[];
}

/** Build a small read-only registry over a fixed adapter list. */
export function createAdapterRegistry(
  adapters: readonly ChainAdapter[],
): ChainAdapterRegistry {
  const byId = new Map(adapters.map((a) => [a.id, a]));
  return {
    list: () => [...adapters],
    ids: () => adapters.map((a) => a.id),
    get: (id: string) => byId.get(id),
    has: (id: string) => byId.has(id),
    live: () => adapters.filter((a) => a.live),
  };
}
