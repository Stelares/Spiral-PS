/**
 * Solana chain adapter — SKELETON, NOT LIVE (Phase 4).
 *
 * Implements the ChainAdapter interface so the scoring engine can one
 * day read Solana activity the same way it reads EVM chains, but it is
 * deliberately not wired into live scoring:
 *
 * - `live` is false and `cap` / `scale` are null (not calibrated).
 * - `fetchSignal` always throws ChainAdapterUnavailableError: there is
 *   no live Solana RPC scoring, no Solana dependency, and no Solana
 *   points anywhere in the live path.
 * - `testStub` returns a synthetic signal for unit tests only.
 *
 * Going live needs a Dev decision first: which Solana RPC to read
 * (public endpoint + rate limits), what the activity signal is (the
 * EVM nonce equivalent does not exist on Solana — transaction
 * signatures must be counted another way), and how cap/scale are
 * calibrated so Solana farming cannot reach the seal alone. Until
 * then this adapter stays out of `chainAdapterRegistry` in
 * lib/score.ts and contributes exactly 0 points.
 */
import {
  ChainAdapterUnavailableError,
  type ChainAdapter,
  type RawSignal,
} from "../chain-adapter";

/** Why Solana scoring is unavailable. Shared by the throw and the tests. */
export const SOLANA_NOT_LIVE_MESSAGE =
  "Solana adapter is not live: no live RPC scoring configured " +
  "(no Solana endpoint, no calibrated cap/scale). " +
  "Solana contributes 0 points to the live humanity score.";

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
export function solanaScoreContribution(_signal: RawSignal): number {
  return 0;
}

/**
 * Shadow observation for Solana (Phase 6). Pure: the adapter is not
 * live, so the observation is always "not live, 0 points" — but the
 * shadow log line names it explicitly, so the day Solana goes live
 * the observation changes in exactly one place and the shadow
 * history shows the before/after. Never a decision: the live score
 * never reads this.
 */
export interface SolanaShadowObservation {
  adapterId: "solana";
  /** Always false while the adapter is not live. */
  live: false;
  /** Always 0 while the adapter is not live. */
  points: 0;
  reason: string;
}

export function solanaShadowObservation(): SolanaShadowObservation {
  return {
    adapterId: "solana",
    live: false,
    points: 0,
    reason: SOLANA_NOT_LIVE_MESSAGE,
  };
}
