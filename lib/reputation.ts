import type { HumanityResult } from "./score";
import type { SocialScore } from "./social";
import {
  TRUST_ENGINE_WEIGHTS,
  trustEngineFromSocial,
  trustEngineFromWallet,
  type TrustDimension,
  type TrustEngineResult,
  type TrustMethod,
} from "./trust-engine";

/**
 * Spiral Verify / Reputation — the Trust Engine dimensions as a
 * PORTABLE reputation, re-exported, never a uniqueness claim.
 *
 * A reputation export is a signed-off snapshot of the three Trust
 * Engine dimensions (reputation / trust / sybil resistance) for one
 * method (wallet | social), versioned and expiring — so a community
 * or platform can carry a member's standing across contexts without
 * re-reading chains or Discord, and without ever learning the exact
 * legacy score, the wallet, or the handle.
 *
 * Hard limits, enforced in code and in the schema:
 *  - Method-labelled: a social export can never be mistaken for a
 *    wallet one (composite capped at 40, label
 *    "social-only-never-verified-human", scoreBand "social-0-40").
 *  - Never uniqueness: no field, label or band asserts one person,
 *    one human, or one identity. The validator REJECTS any export
 *    whose labels claim uniqueness.
 *  - Exact score never exported: only a coarse band
 *    (below-50 / 50-74 / 75-100 wallet, social-0-40 social).
 *  - Expiry: exports live 30 days by default (same TTL as the
 *    signed credential), then must be re-issued. Expired exports
 *    fail validation — a stale reputation is not a reputation.
 *  - No new DB: this module is pure. Issuing an export from a live
 *    Trust Engine result is the caller's job (dashboard / API);
 *    verification of an export is offline, from the JSON alone.
 */

export type { TrustDimension, TrustEngineResult, TrustMethod };
export { TRUST_ENGINE_WEIGHTS, trustEngineFromSocial, trustEngineFromWallet };

export const REPUTATION_SCHEMA_VERSION = "reputation-v1" as const;
/** Default export lifetime: 30 days, matching the credential TTL. */
export const REPUTATION_TTL_DAYS = 30;

export type ReputationScoreBand = "below-50" | "50-74" | "75-100" | "social-0-40";

export interface ReputationExport {
  schema: typeof REPUTATION_SCHEMA_VERSION;
  method: TrustMethod;
  /** Coarse band only — the exact legacy score is never exported. */
  scoreBand: ReputationScoreBand;
  legacyVerifiedHuman: boolean;
  legacyCommunityVerified: boolean;
  reputation: number;
  trust: number;
  sybilResistance: number;
  /** Composite, 0–100 wallet / capped at 40 social. Comparison
   *  only — not a seal, not a rank, not an identity. */
  composite: number;
  /** Machine-readable labels, never a uniqueness claim. */
  labels: string[];
  /** Human-readable caveats carried over from the dimensions. */
  caveats: string[];
  /** True when any input was partial/unavailable. */
  partial: boolean;
  issuedAt: string;
  expiresAt: string;
}

/** Labels that assert uniqueness — rejected by the validator. */
const UNIQUENESS_LABEL_RE = /unique|one-?person|proof-?of-?personhood|single-?human|sybil-?proof/i;

export function scoreBandFor(result: TrustEngineResult): ReputationScoreBand {
  if (result.method === "social") return "social-0-40";
  const pct = result.legacyScore * 100;
  if (pct >= 75) return "75-100";
  if (pct >= 50) return "50-74";
  return "below-50";
}

function fromTrustEngine(
  result: TrustEngineResult,
  opts: { ttlDays?: number; now?: Date } = {},
): ReputationExport {
  const now = opts.now ?? new Date();
  const ttlDays = opts.ttlDays ?? REPUTATION_TTL_DAYS;
  const caveats = [
    ...new Set([
      ...result.reputation.caveats,
      ...result.trust.caveats,
      ...result.sybilResistance.caveats,
    ]),
  ];
  return {
    schema: REPUTATION_SCHEMA_VERSION,
    method: result.method,
    scoreBand: scoreBandFor(result),
    legacyVerifiedHuman: result.legacyVerifiedHuman,
    legacyCommunityVerified: result.legacyCommunityVerified,
    reputation: result.reputation.score,
    trust: result.trust.score,
    sybilResistance: result.sybilResistance.score,
    composite: result.composite,
    labels: [...result.labels],
    caveats,
    partial: result.partial,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000).toISOString(),
  };
}

/** Build a portable reputation from an already-computed wallet result. */
export function reputationFromWallet(
  h: HumanityResult,
  opts: { ttlDays?: number; now?: Date } = {},
): ReputationExport {
  return fromTrustEngine(trustEngineFromWallet(h), opts);
}

/** Build a portable reputation from an already-computed social result. */
export function reputationFromSocial(
  s: SocialScore,
  opts: { ttlDays?: number; now?: Date } = {},
): ReputationExport {
  return fromTrustEngine(trustEngineFromSocial(s), opts);
}

/** Build a portable reputation from a Trust Engine result directly. */
export function reputationFromTrustEngine(
  result: TrustEngineResult,
  opts: { ttlDays?: number; now?: Date } = {},
): ReputationExport {
  return fromTrustEngine(result, opts);
}

export function isReputationExpired(
  profile: ReputationExport,
  now = new Date(),
): boolean {
  const exp = new Date(profile.expiresAt).getTime();
  return Number.isNaN(exp) || exp <= now.getTime();
}

export type ReputationParseResult =
  | { ok: true; profile: ReputationExport }
  | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Validates an imported reputation export. Accepts a parsed JSON
 * value or a JSON string. Rejects: wrong/missing schema version,
 * wrong method, out-of-range dimensions, a social composite above
 * 40, a social export claiming Verified Human, any uniqueness label,
 * missing/invalid dates, and expired exports. Returns the typed
 * profile on success — callers must not trust an unchecked import.
 */
export function parseReputationExport(input: unknown): ReputationParseResult {
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      return { ok: false, error: "invalid-json" };
    }
  }
  if (!isRecord(value)) return { ok: false, error: "not-an-object" };
  if (value.schema !== REPUTATION_SCHEMA_VERSION) {
    return { ok: false, error: "unsupported-schema-version" };
  }
  if (value.method !== "wallet" && value.method !== "social" && value.method !== "combined") {
    return { ok: false, error: "invalid-method" };
  }
  const method = value.method as TrustMethod;
  const bands: ReputationScoreBand[] = ["below-50", "50-74", "75-100", "social-0-40"];
  if (typeof value.scoreBand !== "string" || !(bands as string[]).includes(value.scoreBand)) {
    return { ok: false, error: "invalid-score-band" };
  }
  if (method === "social" && value.scoreBand !== "social-0-40") {
    return { ok: false, error: "social-must-use-social-band" };
  }
  if (method !== "social" && value.scoreBand === "social-0-40") {
    return { ok: false, error: "wallet-must-not-use-social-band" };
  }
  for (const field of ["reputation", "trust", "sybilResistance", "composite"] as const) {
    const v = value[field];
    if (!isFiniteNumber(v) || v < 0 || v > 100) {
      return { ok: false, error: `invalid-${field}` };
    }
  }
  if (method === "social" && (value.composite as number) > 40) {
    return { ok: false, error: "social-composite-above-cap" };
  }
  if (typeof value.legacyVerifiedHuman !== "boolean" || typeof value.legacyCommunityVerified !== "boolean") {
    return { ok: false, error: "invalid-seal-flags" };
  }
  if (method === "social" && value.legacyVerifiedHuman === true) {
    return { ok: false, error: "social-cannot-be-verified-human" };
  }
  if (!Array.isArray(value.labels) || !value.labels.every((l) => typeof l === "string")) {
    return { ok: false, error: "invalid-labels" };
  }
  if (value.labels.some((l) => UNIQUENESS_LABEL_RE.test(l as string))) {
    return { ok: false, error: "uniqueness-claim-rejected" };
  }
  if (!Array.isArray(value.caveats) || !value.caveats.every((c) => typeof c === "string")) {
    return { ok: false, error: "invalid-caveats" };
  }
  if (typeof value.partial !== "boolean") return { ok: false, error: "invalid-partial" };
  const issued = new Date(value.issuedAt as string).getTime();
  const expires = new Date(value.expiresAt as string).getTime();
  if (Number.isNaN(issued) || Number.isNaN(expires) || expires <= issued) {
    return { ok: false, error: "invalid-dates" };
  }
  const profile = value as unknown as ReputationExport;
  if (isReputationExpired(profile)) return { ok: false, error: "expired" };
  return { ok: true, profile };
}

/** Serializes an export for transport/storage. */
export function exportReputation(profile: ReputationExport): string {
  return JSON.stringify(profile);
}
