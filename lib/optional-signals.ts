import { sha256Scoped } from "./crypto";
import { VERIFIED_THRESHOLD } from "./score";

/**
 * Phase 5 — modular opt-in light signals (GitHub, ENS, Lens, Farcaster).
 *
 * Pure module: no provider API calls, no new OAuth apps, no network,
 * no database. A signal only exists when the user explicitly opted in
 * to link that provider (a consent flag per provider); without
 * consent a provider contributes 0 points and no record of it is
 * kept at all.
 *
 * Privacy: only a hash/presence flag plus a coarse age band is ever
 * stored — never the raw handle, never profile content. The hash is
 * scoped per provider so hashes for different providers are
 * unlinkable (see hashOptionalSignalHandle).
 *
 * Caps (documented, enforced in code):
 * - GitHub 3, ENS 2, Lens 2, Farcaster 3 — total light-signal cap 10.
 * - Light signals alone can NEVER reach the Verified Human bar
 *   (50 points) and can NEVER grant any seal: the total cap (10) is
 *   below the bar, and `lightSignalsCanGrantSeal` is false by
 *   construction. The seal decision itself is untouched — it still
 *   lives in lib/score.ts / lib/verification.ts, and V1 thresholds
 *   are unchanged.
 */

// ---------------------------------------------------------------------------
// Providers and caps
// ---------------------------------------------------------------------------

export type OptionalSignalProvider = "github" | "ens" | "lens" | "farcaster";

export const OPTIONAL_SIGNAL_PROVIDERS: readonly OptionalSignalProvider[] = [
  "github",
  "ens",
  "lens",
  "farcaster",
];

/** Per-signal point cap, in whole points (0–100 scale). */
export const OPTIONAL_SIGNAL_CAPS: Record<OptionalSignalProvider, number> = {
  github: 3,
  ens: 2,
  lens: 2,
  farcaster: 3,
};

/** Total light-signal cap: the sum of the per-signal caps. */
export const LIGHT_SIGNALS_TOTAL_CAP = Object.values(OPTIONAL_SIGNAL_CAPS).reduce(
  (sum, cap) => sum + cap,
  0,
); // 10

/** The Verified Human bar in whole points — the single source is lib/score.ts. */
export const VERIFIED_HUMAN_MIN_POINTS = Math.round(VERIFIED_THRESHOLD * 100); // 50

// ---------------------------------------------------------------------------
// Age bands (coarse only — no exact dates are stored)
// ---------------------------------------------------------------------------

export type OptionalSignalAgeBand = "new" | "established" | "long-standing";

/** Account age in days → coarse band. Null/undefined age → null (unknown). */
export function signalAgeBand(ageDays: number | null | undefined): OptionalSignalAgeBand | null {
  if (ageDays === null || ageDays === undefined || !Number.isFinite(ageDays)) return null;
  if (ageDays >= 365) return "long-standing";
  if (ageDays >= 90) return "established";
  return "new";
}

/**
 * Points for one linked provider by age band. An unknown age earns
 * the lowest non-zero value (presence only); older accounts earn up
 * to the provider's cap. No band ever exceeds the cap.
 */
const POINTS_BY_BAND: Record<
  OptionalSignalProvider,
  Record<OptionalSignalAgeBand | "unknown", number>
> = {
  github: { new: 1, established: 2, "long-standing": 3, unknown: 1 },
  ens: { new: 1, established: 2, "long-standing": 2, unknown: 1 },
  lens: { new: 1, established: 2, "long-standing": 2, unknown: 1 },
  farcaster: { new: 1, established: 2, "long-standing": 3, unknown: 1 },
};

/** Points for one consented link. Pure. */
export function optionalSignalPoints(
  provider: OptionalSignalProvider,
  ageBand: OptionalSignalAgeBand | null,
): number {
  const band = ageBand ?? "unknown";
  return POINTS_BY_BAND[provider][band];
}

// ---------------------------------------------------------------------------
// Consent gating + privacy-preserving records
// ---------------------------------------------------------------------------

/**
 * One provider the user linked, with its explicit consent flag.
 * `handle` is the raw handle the user consented to link — it is
 * hashed at the boundary (hashOptionalSignalHandle) and never stored
 * or logged raw. `ageDays` is the linked account's age, kept only
 * long enough to derive the coarse band.
 */
export interface OptionalSignalLink {
  provider: OptionalSignalProvider;
  /** Explicit per-provider opt-in. False/missing = no signal at all. */
  consented: boolean;
  handle?: string | null;
  ageDays?: number | null;
}

/**
 * What is stored for a linked signal: presence + a scoped hash of
 * the handle (or null when no handle was given) + the coarse age
 * band + the points. No raw handle, no profile content, no dates.
 */
export interface LinkedOptionalSignal {
  provider: OptionalSignalProvider;
  handleHash: string | null;
  ageBand: OptionalSignalAgeBand | null;
  points: number;
}

/**
 * Scoped SHA-256 of a linked handle. The provider scope keeps hashes
 * unlinkable across providers; the handle is lower-cased and trimmed
 * first so the same handle hashes the same way.
 */
export function hashOptionalSignalHandle(provider: OptionalSignalProvider, handle: string): string {
  return sha256Scoped(`optional-signal:${provider}`, handle.trim().toLowerCase());
}

export interface OptionalSignalsResult {
  /** One record per consented link, in input order. */
  signals: LinkedOptionalSignal[];
  /** Sum of signal points, capped at LIGHT_SIGNALS_TOTAL_CAP. */
  totalPoints: number;
}

/**
 * Compute the light signals for a set of links. Unconsented links
 * are dropped entirely: 0 points and no record. The total is capped
 * at LIGHT_SIGNALS_TOTAL_CAP (10).
 */
export function computeOptionalSignals(links: readonly OptionalSignalLink[]): OptionalSignalsResult {
  const signals: LinkedOptionalSignal[] = [];
  for (const link of links) {
    if (!link.consented) continue;
    const ageBand = signalAgeBand(link.ageDays);
    signals.push({
      provider: link.provider,
      handleHash: link.handle ? hashOptionalSignalHandle(link.provider, link.handle) : null,
      ageBand,
      points: optionalSignalPoints(link.provider, ageBand),
    });
  }
  const totalPoints = Math.min(
    signals.reduce((sum, s) => sum + s.points, 0),
    LIGHT_SIGNALS_TOTAL_CAP,
  );
  return { signals, totalPoints };
}

// ---------------------------------------------------------------------------
// The never-alone-for-seal invariant
// ---------------------------------------------------------------------------

/**
 * Light signals alone can never grant any seal: even every provider
 * linked at maximum age totals LIGHT_SIGNALS_TOTAL_CAP (10), below
 * the Verified Human bar (50). This is false by construction, not by
 * a runtime check on the caller — there is no input that makes it
 * true.
 */
export function lightSignalsCanGrantSeal(lightPoints: number): boolean {
  void lightPoints;
  return false;
}

/**
 * Total score when light signals top up an on-chain score. The seal
 * decision is unchanged (lib/verification.ts): light points are a
 * bonus on top of the chain score, never a substitute for it.
 */
export function combineWithLightSignals(chainPoints: number, lightPoints: number): number {
  return Math.min(100, Math.max(0, chainPoints) + Math.max(0, lightPoints));
}

/**
 * The invariant, as a checkable fact: light signals alone (chain
 * score 0) stay below the Verified Human bar.
 */
export function lightSignalsAloneBelowSeal(lightPoints: number): boolean {
  return combineWithLightSignals(0, lightPoints) < VERIFIED_HUMAN_MIN_POINTS;
}
