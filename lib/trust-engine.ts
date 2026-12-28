import {
  VERIFIED_HUMAN_MIN_SCORE,
  VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS,
  scoreToPct,
  type HumanityResult,
} from "./score";
import type { SocialScore } from "./social";
import {
  applyScoreDecay,
  detectAnomalies,
  revalidationStatus,
  type AnomalyInput,
  type AnomalyReport,
  type DecayedScore,
  type RevalidationStatus,
} from "./anomaly";
import {
  clusterFlagForWallet,
  detectFundingClusters,
  type ClusterWalletInput,
  type SybilCluster,
} from "./sybil-cluster";
import type { DerivedHistoryFeatures } from "./history-provider";
import type { SolanaShadowObservation } from "./adapters/solana";
import { loadSybilConfig, SYBIL_CONFIG_DEFAULTS } from "./sybil-config";

/**
 * Re-exports of the canonical Verified Human thresholds (DUP-A2):
 * the bar lives in lib/score.ts; these names are kept so existing
 * importers (e.g. scripts/test-trust-v2-evidence.ts) keep working.
 */
export {
  VERIFIED_HUMAN_MIN_SCORE as VERIFIED_HUMAN_SCORE_FLOOR,
  VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS as WALLET_AGE_VERIFIED_HUMAN_FLOOR_DAYS,
} from "./score";

/**
 * Spiral Trust Engine v2 — PARALLEL, READ-ONLY, NOT LIVE.
 *
 * Purpose: split the single 0–100 humanity score into three honest,
 * separately-auditable dimensions, without changing the legacy score,
 * seals, API contract, passes, ZK, or any UI:
 *
 *  - reputation: sustained on-chain / social activity over time.
 *  - trust: how complete and consistent the evidence is.
 *  - sybilResistance: how expensive it is to fake this profile
 *    (breadth across networks/groups, not one cheap signal).
 *
 * This module is PURE: it only transforms an already-computed
 * HumanityResult and/or SocialScore. It makes no network calls, no
 * DB calls, and no decisions about seals. The legacy score stays the
 * only score used by /api/verify, Discord /verify, passes and ZK
 * until Dev explicitly activates v2 after a comparison period.
 *
 * v2 adds an OPTIONAL wallet-age signal (first-seen transaction,
 * supplied by the caller — the current RPC reads in lib/score.ts
 * only return txCount/balance, so first-activity age is NOT
 * available from them). Age feeds Reputation + Sybil Resistance
 * in tiers; UNKNOWN age caps both dimensions and is never treated
 * as fraud — it is unproven age, not evidence of fakery.
 *
 * v2 ALSO accepts a third, labelled evidence input — a human-check
 * record `{ provider, passedAt, expiresAt } | null` (server-verified
 * antibot challenge; the route that mints it is P2's work, this
 * module only consumes the record). The human check is a LABELLED
 * input, not a weighted one: it does NOT change any dimension score
 * (no weight was invented for it — see `evaluateVerificationV2`),
 * it appears in labels/signals, and it GATES the V2 "Verified
 * Human" decision together with wallet + score + wallet age
 * (bar A, review §2.4). The decision itself (`evaluateVerificationV2`
 * / `VerificationDecisionV2`) names every input's contribution,
 * expiry and revocation, and carries a confidence label — it never
 * claims absolute humanity or uniqueness.
 *
 * The decision is PURE (no network/DB) and is OFF by default:
 * `trustV2DecisionsEnabled()` reads `SPIRALID_TRUST_V2_DECISIONS`
 * (default OFF; shadow/parallel observation stays ON as today).
 * Nothing in this module decides a live seal — V1 still does.
 *
 * Honest limits, stated in code and in TRUST-ENGINE.md:
 *  - No dimension proves a unique human. A bought aged wallet or a
 *    bought aged Discord account can still score well; the engine
 *    only raises the price of faking one more identity.
 *  - A wallet score is activity, not identity. A ZK proof proves a
 *    score band for one audience, not uniqueness.
 *  - Social evidence is weaker by design (max 40 legacy points) and
 *    is never mapped to Verified Human.
 */

export type TrustMethod = "wallet" | "social" | "combined";

export interface TrustDimension {
  /** 0–100, one decimal. */
  score: number;
  /** What fed it, in plain words — no hidden weights. */
  signals: string[];
  /** Why it is capped / uncertain, if anything. */
  caveats: string[];
}

export interface TrustEngineResult {
  method: TrustMethod;
  /** Legacy score, unchanged, 0–1 (wallet) or 0–0.40 (social). */
  legacyScore: number;
  /** Legacy seal, unchanged. */
  legacyVerifiedHuman: boolean;
  legacyCommunityVerified: boolean;
  reputation: TrustDimension;
  trust: TrustDimension;
  sybilResistance: TrustDimension;
  /** Weighted composite, 0–100, for COMPARISON ONLY — not a seal. */
  composite: number;
  /** composite - legacy*100, for the A/B comparison report. */
  deltaVsLegacy: number;
  /** Machine-readable labels, never a uniqueness claim. */
  labels: string[];
  /** Versioned so a future weight change is a new version, not a silent drift. */
  version: typeof TRUST_ENGINE_VERSION;
  /** True when any input was partial/unavailable. */
  partial: boolean;
  /**
   * Phase 3 experimental signals (SHADOW ONLY, additive, optional):
   * anomaly flags, decayed score, revalidation status, and the
   * funding-cluster flag for this wallet. Present only when the
   * caller supplied `experimentalInput` to `trustEngineFromWallet`.
   * These are OBSERVATIONS — they never change a dimension, the
   * composite, the V2 decision, a seal, or any live response. V1
   * remains the only decision. Absent (undefined) when no
   * experimental input was given, and always absent on social
   * results (no wallet, so no wallet anomalies/decay/cluster apply).
   */
  experimental?: TrustEngineExperimental;
  /**
   * Solana shadow observation (SHADOW ONLY, Phase 8). The engine
   * NEVER computes this: `recordTrustShadow` (lib/trust-shadow.ts)
   * attaches it when the caller supplied a Solana address, so the
   * observation rides on the same return the caller already gets.
   * It is an observation — the adapter is not live, `live` is
   * false and `points` is 0 — and it never changes a dimension,
   * the composite, a decision, a seal, or any live score. Absent
   * (undefined) when no Solana address was supplied.
   */
  solanaShadow?: SolanaShadowObservation;
  /**
   * V2 verification decision (bar A) for the evidence supplied with
   * this evaluation — wallet link implied by the method, wallet age
   * and human check from the options. Pure, advisory, and OFF as a
   * live decision by default (see `trustV2DecisionsEnabled`).
   * Always present so callers can read the evidence breakdown
   * without re-deriving it.
   */
  verification: VerificationDecisionV2;
}

/**
 * Phase 3 experimental signals — SHADOW ONLY. Every field here is
 * an observation computed alongside V1/V2, never an input to any
 * dimension, composite, decision, seal, or live response. See
 * `lib/anomaly.ts` (detectors + decay + revalidation) and
 * `lib/sybil-cluster.ts` (funding clusters) for the sources, the
 * constants, and the honest limits — most importantly that the
 * gas-pattern and bridge detectors and the funding-cluster detector
 * have NO live data source yet (no tx-history/indexer in this
 * codebase), so in production today their inputs are absent and
 * they report "unknown", never a flag.
 */
export interface TrustEngineExperimental {
  /** The three anomaly heuristics (spike / gas / bridge). */
  anomalies: AnomalyReport;
  /** Decayed score — DISPLAY ONLY. The stored/live score never changes. */
  decayedScore: DecayedScore;
  /** 90-day revalidation flag, reusing lib/pass.ts (existing). */
  revalidation: RevalidationStatus;
  /** The funding-source cluster this wallet belongs to, if any (hashes only). */
  clusterFlag: SybilCluster | null;
  /**
   * Phase 7 history-derived features (SHADOW ONLY): first-funder
   * hash, last-activity day, gas stats, bridge counts — derived
   * features ONLY, never raw transfers (see
   * lib/history-provider.ts). Present only when the caller
   * supplied history-derived features; absent when the history
   * source was unavailable (the detectors then abstain, as today).
   */
  history?: DerivedHistoryFeatures;
  /** True when any anomaly raised or the wallet is in a flagged cluster. */
  anySignal: boolean;
}

/** Optional inputs for the experimental signals. Every field is
 *  optional; anything omitted abstains (unknown, no flag, no decay)
 *  instead of guessing. Callers pass what they actually have. */
export interface TrustEngineExperimentalInput {
  /** Anomaly heuristic inputs (each heuristic optional). */
  anomaly?: AnomalyInput;
  /** Days since the wallet's last activity; null = unknown (no
   *  decay). NO live source today — lib/score.ts reads txCount /
   *  balance only, never a transaction list. */
  daysSinceLastActivity?: number | null;
  /** Last score-read time (pass `score_updated_at`), for the
   *  revalidation flag. Null/unknown → revalidation due. */
  scoreUpdatedAt?: Date | string | null;
  /** Funding-cluster batch: the wallets to cluster + the wallet
   *  this evaluation is about. No live source today (needs a
   *  tx-history/indexer); omit until one exists. */
  cluster?: {
    wallets: ClusterWalletInput[];
    walletId: string;
    minClusterSize?: number;
  };
  /**
   * Phase 7 history-derived features (SHADOW ONLY): the output of
   * `deriveHistoryFeatures` (lib/history-provider.ts) — first-
   * funder hash, last-activity day, gas stats, bridge counts.
   * Carried through so the experimental return holds ONLY
   * derived features, never raw transfers. The anomaly inputs
   * above are built FROM these features by
   * `historyFeaturesToExperimentalInput`; this field is the echo.
   */
  history?: DerivedHistoryFeatures;
  /** Evaluation time for the revalidation flag; defaults to now. */
  nowMs?: number;
}

/**
 * Pure: build the experimental signals from the optional inputs.
 * Deterministic for fixed inputs. No network, no DB. This is the
 * single wiring point: `trustEngineFromWallet` calls it when the
 * caller supplied `experimentalInput`, and `recordTrustShadow`
 * forwards the caller's input through. Nothing else reads it.
 */
export function computeExperimentalSignals(
  legacyScorePct: number,
  input: TrustEngineExperimentalInput = {},
): TrustEngineExperimental {
  const anomalies = detectAnomalies(input.anomaly ?? {});
  const decayedScore = applyScoreDecay(legacyScorePct, input.daysSinceLastActivity ?? null);
  const revalidation = revalidationStatus(input.scoreUpdatedAt ?? null, input.nowMs ?? Date.now());
  const clusterFlag =
    input.cluster !== undefined
      ? clusterFlagForWallet(
          detectFundingClusters(input.cluster.wallets, {
            minClusterSize: input.cluster.minClusterSize,
          }),
          input.cluster.walletId,
        )
      : null;
  return {
    anomalies,
    decayedScore,
    revalidation,
    clusterFlag,
    // Phase 7: echo the history-derived features when the caller
    // supplied them (derived features only — never raw transfers).
    // Absent when the history source was unavailable, so existing
    // callers see exactly the shape they saw before.
    ...(input.history !== undefined ? { history: input.history } : {}),
    anySignal: anomalies.anyRaised || clusterFlag !== null,
  };
}

/** Engine version — bump on ANY weight/formula change, never silently.
 *  v2.1 (2026-12-21): Sybil gains the native-balance signal (a wallet
 *  with transactions but no native balance on any read mainnet loses
 *  10 sybil points, labelled "no-native-balance"); the sealed-low-
 *  composite label is additive only and changes no weight. */
export const TRUST_ENGINE_VERSION = "trust-engine-v2.1" as const;

/**
 * Sybil penalty for a wallet with on-chain activity but no native
 * balance on any mainnet whose balance was actually read. A farmed
 * wallet is usually drained to ~zero after its transactions; a real
 * user usually keeps some native balance somewhere. The penalty is
 * modest and labelled — a legitimate user who spent everything is
 * dinged 10 points in a shadow-only dimension, never blocked — and
 * it never fires when every balance read failed (unknown, not
 * absent). No new data: `hasBalance` is already read by V1.
 */
export const NO_NATIVE_BALANCE_SYBIL_PENALTY = SYBIL_CONFIG_DEFAULTS.noNativeBalancePenalty;

/**
 * Wallet age, in days since the first-seen transaction. OPTIONAL:
 * the current RPC reads (lib/score.ts) return txCount/balance only,
 * so first-activity age is not available from them today — a caller
 * that can supply it (e.g. a first-tx lookup) passes it here, and a
 * caller that cannot passes null/undefined. Unknown age CAPS
 * reputation and sybil resistance; it is never treated as fraud.
 */
export type WalletAgeDays = number | null | undefined;

export type WalletAgeTierId = "unknown" | "new" | "established" | "mature" | "veteran";

export interface WalletAgeTier {
  tier: WalletAgeTierId;
  /** Human-readable, e.g. "365+ days (veteran)". */
  label: string;
  /** Points added to Reputation for this tier. */
  reputationPoints: number;
  /** Points added to Sybil Resistance for this tier. */
  sybilPoints: number;
  /** True when age is unknown — dimensions are capped, not zeroed. */
  unknown: boolean;
}

/** Age tiers: <30d, 30–180d, 180–365d, 365d+. Tiers, not a smooth
 *  curve — auditable, and a 29-day-old wallet scores the same 0
 *  as a 1-day-old one. Age is a time cost, not identity: a bought
 *  aged wallet still passes, so the top tier is +15, never a seal. */
export function walletAgeTier(ageDays: WalletAgeDays): WalletAgeTier {
  const config = loadSybilConfig();
  if (ageDays === null || ageDays === undefined || !Number.isFinite(ageDays) || ageDays < 0) {
    return {
      tier: "unknown",
      label: "age unknown (no first-tx source)",
      reputationPoints: 0,
      sybilPoints: 0,
      unknown: true,
    };
  }
  if (ageDays < config.ageEstablishedDays)
    return {
      tier: "new",
      label: `<${config.ageEstablishedDays} days (new)`,
      reputationPoints: 0,
      sybilPoints: 0,
      unknown: false,
    };
  if (ageDays < config.ageMatureDays)
    return {
      tier: "established",
      label: `${config.ageEstablishedDays}–${config.ageMatureDays} days (established)`,
      reputationPoints: config.ageEstablishedPoints,
      sybilPoints: config.ageEstablishedPoints,
      unknown: false,
    };
  if (ageDays < config.ageVeteranDays)
    return {
      tier: "mature",
      label: `${config.ageMatureDays}–${config.ageVeteranDays} days (mature)`,
      reputationPoints: config.ageMaturePoints,
      sybilPoints: config.ageMaturePoints,
      unknown: false,
    };
  return {
    tier: "veteran",
    label: `${config.ageVeteranDays}+ days (veteran)`,
    reputationPoints: config.ageVeteranPoints,
    sybilPoints: config.ageVeteranPoints,
    unknown: false,
  };
}

/** When age is unknown, reputation and sybil resistance cannot claim
 *  sustained history, so both are capped here. The cap is a ceiling
 *  on certainty, NOT a fraud signal: a real user whose age simply
 *  was not read still scores up to the cap. */
export const UNKNOWN_AGE_REPUTATION_CAP = SYBIL_CONFIG_DEFAULTS.unknownAgeCap;
export const UNKNOWN_AGE_SYBIL_CAP = SYBIL_CONFIG_DEFAULTS.unknownAgeCap;

const clamp100 = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

function walletDimensions(
  h: HumanityResult,
  walletAgeDays: WalletAgeDays = null,
  extra: { walletAgeSource?: string; humanCheck?: HumanCheckInput; now?: Date | string } = {},
): {
  reputation: TrustDimension;
  trust: TrustDimension;
  sybilResistance: TrustDimension;
  partial: boolean;
  age: WalletAgeTier;
  /** True when the wallet transacts but holds no native balance on
   *  any read mainnet (v2.1 balance signal — see sybilResistance). */
  noNativeBalance: boolean;
} {
  const partial = !h.complete;
  const ageCap = loadSybilConfig().unknownAgeCap;
  const mainnets = h.breakdown.filter((n) => !n.testnet);
  const active = mainnets.filter((n) => (n.txCount ?? 0) >= 3);
  const totalTx = h.txCount ?? 0;
  const age = walletAgeTier(walletAgeDays);
  const ageSourceSuffix = extra.walletAgeSource ? ` (source: ${extra.walletAgeSource})` : "";
  // Human check is a LABELLED input to the dimensions: it is named
  // in signals/caveats but carries NO numeric weight — no weight
  // was invented for it. It gates the Verified Human decision
  // (bar A) instead of inflating any dimension.
  const hc = humanCheckStatus(extra.humanCheck ?? null, extra.now ?? new Date());
  const humanCheckSignal =
    extra.humanCheck === null || extra.humanCheck === undefined
      ? "human check: none on record"
      : `human check: ${extra.humanCheck.provider} — ${hc.status} (${hc.detail})`;

  // Reputation: sustained activity. Ethereum history weighs most
  // (it already does in the legacy score); breadth and balance add
  // a little. A fresh wallet is 0; a long multi-network history is ~90+.
  // Wallet age adds up to +15 (veteran tier). Unknown age caps the
  // dimension at 85 — sustained history cannot be claimed without
  // any age evidence, but the wallet is NOT penalised as fraud.
  const eth = h.breakdown.find((n) => n.id === "ethereum");
  const ethPoints = eth?.points ?? 0;
  const reputationScore = age.unknown
    ? Math.min(
        ageCap,
        clamp100(
          ethPoints * 0.9 + // up to ~49.5
            h.breadthPoints * 2 + // up to 28
            h.balancePoints * 2 + // up to 12
            Math.min(10, active.length * 2.5), // up to 10
        ),
      )
    : clamp100(
        ethPoints * 0.9 +
          h.breadthPoints * 2 +
          h.balancePoints * 2 +
          Math.min(10, active.length * 2.5) +
          age.reputationPoints,
      );

  // Trust: completeness + consistency of the evidence itself.
  // Completeness alone earns nothing — an empty wallet read fully
  // is still no evidence (trust 0). Evidence (active networks,
  // transactions) is what completeness then multiplies.
  // A partial RPC read caps trust; a single-network profile caps it
  // lower than a multi-network one, even at the same legacy score.
  // Wallet age does NOT feed trust: age is history, not evidence
  // quality.
  const completeness = h.checkedNetworks / Math.max(1, h.totalNetworks);
  const trustScore = clamp100(
    completeness *
      (Math.min(40, active.length * 10) +
        (totalTx >= 100 ? 15 : totalTx >= 20 ? 10 : totalTx >= 3 ? 5 : 0) +
        (totalTx > 0 ? 20 : 0)),
  );

  // Sybil resistance: cost to fake. Breadth is the main cost driver;
  // one cheap L2 farmed hard scores low here even if its legacy
  // points are non-trivial. Testnet-only activity scores near 0.
  // Wallet age adds up to +15: sustaining a wallet for a year costs
  // time (or money, on the bought-wallet market). Unknown age caps
  // the dimension at 85, same rationale as reputation.
  //
  // Native-balance signal (v2.1): a wallet with mainnet transactions
  // but no native balance on any mainnet whose balance was read is
  // cheaper to fake — the farmer drains the wallet after farming.
  // Only a DEFINITE absence counts (at least one balance read
  // returned false, none true); an unreadable balance is unknown,
  // never a penalty. The penalty is modest (-10) and labelled, so a
  // legitimate user who spent everything is only dinged in shadow.
  const mainnetTx = mainnets.reduce((s, n) => s + (n.txCount ?? 0), 0);
  const balanceRead = mainnets.filter((n) => n.hasBalance !== null);
  const balanceHeld = mainnets.filter((n) => n.hasBalance === true);
  const noNativeBalance =
    mainnetTx >= 3 && balanceRead.length >= 1 && balanceHeld.length === 0;
  const balanceUnknown = balanceRead.length === 0;
  const mainnetPoints = mainnets.reduce((s, n) => s + n.points, 0);
  const topShare = mainnetPoints > 0 ? Math.max(...mainnets.map((n) => n.points)) / mainnetPoints : 1;
  const sybilConfig = loadSybilConfig();
  const sybilBase = clamp100(
    Math.min(60, h.breadthPoints * 3.5) + // breadth is the cost
      Math.min(25, active.length * 6) +
      (1 - topShare) * 15 - // not concentrated in one network
      (noNativeBalance ? sybilConfig.noNativeBalancePenalty : 0),
  );
  const sybilScore = age.unknown
    ? Math.min(sybilConfig.unknownAgeCap, sybilBase)
    : clamp100(sybilBase + age.sybilPoints);

  const ageCaveat = age.unknown
    ? [`wallet age unknown — reputation/sybil capped at ${ageCap}; unknown age is not fraud, just unproven age`]
    : [];
  const balanceCaveat = balanceUnknown
    ? ["native balance unreadable on all mainnets — no balance signal, not a penalty"]
    : [];

  return {
    reputation: {
      score: reputationScore,
      signals: [
        `ethereum ${ethPoints}/55 pts`,
        `${active.length} active mainnets`,
        `breadth +${h.breadthPoints}, balance +${h.balancePoints}`,
        `wallet age: ${age.label}${age.unknown ? "" : ` (+${age.reputationPoints} rep)`}${ageSourceSuffix}`,
      ],
      caveats: [...(partial ? ["partial RPC read — some networks unavailable"] : []), ...ageCaveat],
    },
    trust: {
      score: trustScore,
      signals: [
        `${h.checkedNetworks}/${h.totalNetworks} networks read`,
        `${totalTx} transactions counted`,
        humanCheckSignal,
      ],
      caveats: [
        ...(partial ? ["trust is capped while the read is partial — re-check before deciding"] : []),
        ...(hc.status !== "fresh" && extra.humanCheck !== null && extra.humanCheck !== undefined
          ? [`human check is ${hc.status} — it does not add trust, and it gates the Verified Human decision`]
          : []),
      ],
    },
    sybilResistance: {
      score: sybilScore,
      signals: [
        `breadth +${h.breadthPoints} pts`,
        `largest network share ${Math.round(topShare * 100)}%`,
        `${active.length} active mainnets`,
        noNativeBalance
          ? `no native balance on ${balanceRead.length} read mainnet(s) despite ${mainnetTx} transactions (−${sybilConfig.noNativeBalancePenalty} sybil)`
          : `native balance on ${balanceHeld.length} mainnet(s)`,
        `wallet age: ${age.label}${age.unknown ? "" : ` (+${age.sybilPoints} sybil)`}${ageSourceSuffix}`,
      ],
      caveats: [
        "activity only — a bought aged wallet can still pass; this raises cost, it does not prove uniqueness",
        ...ageCaveat,
        ...balanceCaveat,
      ],
    },
    partial,
    age,
    noNativeBalance,
  };
}

function socialDimensions(s: SocialScore): {
  reputation: TrustDimension;
  trust: TrustDimension;
  sybilResistance: TrustDimension;
  partial: boolean;
} {
  const partial = !s.complete;
  // Social reputation is capped by design: 40 legacy points max.
  // Scale it to 0–100 for display, but keep the cap visible.
  const reputationScore = clamp100((s.points / 40) * 100);
  const trustScore = clamp100(
    (s.complete ? 70 : 35) + s.groups * 7 + (s.sealed ? 9 : 0),
  );
  // Sybil: groups + floors are the cost (age + membership + roles).
  const sybilScore = clamp100(
    s.groups * 18 + (s.floors.accountDays !== null && s.floors.accountDays >= 180 ? 12 : 0) +
      (s.floors.guildDays !== null && s.floors.guildDays >= 60 ? 12 : 0),
  );
  return {
    reputation: {
      score: reputationScore,
      signals: s.breakdown.map((b) => `${b.label}: ${b.points}/${b.maxPoints}`),
      caveats: ["social proof only — max 40 legacy points, never Verified Human"],
    },
    trust: {
      score: trustScore,
      signals: [`${s.groups} contributing signal groups`, s.sealed ? "seal floors met" : "seal floors not met"],
      caveats: partial ? ["partial Discord read — re-verify before deciding"] : [],
    },
    sybilResistance: {
      score: sybilScore,
      signals: [`${s.groups} independent groups`, `account ${s.floors.accountDays ?? "?"}d, guild ${s.floors.guildDays ?? "?"}d`],
      caveats: [
        "an aged account costs ~US$ 1–11 on the open market — this seal fits low-value use only (<~US$ 10/account)",
      ],
    },
    partial,
  };
}

/** Composite weights, v2. Development fallbacks; live values come from config. */
export const TRUST_ENGINE_WEIGHTS = {
  reputation: SYBIL_CONFIG_DEFAULTS.weightReputation,
  trust: SYBIL_CONFIG_DEFAULTS.weightTrust,
  sybilResistance: SYBIL_CONFIG_DEFAULTS.weightSybil,
} as const;

function liveTrustEngineWeights() {
  const config = loadSybilConfig();
  return {
    reputation: config.weightReputation,
    trust: config.weightTrust,
    sybilResistance: config.weightSybil,
  };
}

export interface TrustEngineWalletOptions {
  /**
   * Days since the wallet's first-seen transaction. Optional:
   * omit (or pass null) when the caller has no first-tx source —
   * the engine then caps reputation/sybil at 85 and says so.
   * Never treated as fraud when unknown.
   * Superseded by `walletAgeEvidence` when both are given.
   */
  walletAgeDays?: WalletAgeDays;
  /**
   * Wallet-age evidence as an explicit labelled input (age +
   * provenance, e.g. the multi-chain first-tx lookup). Takes
   * precedence over `walletAgeDays` when present.
   */
  walletAgeEvidence?: WalletAgeEvidence;
  /**
   * Human-check evidence (server-verified antibot challenge), if
   * the caller has it. Labelled input only: named in signals and
   * labels, and it gates the V2 Verified Human decision (bar A) —
   * it never changes a dimension score.
   */
  humanCheck?: HumanCheckInput;
  /** Evaluation time for human-check expiry; defaults to now. */
  now?: Date | string;
  /**
   * Phase 3 experimental inputs (SHADOW ONLY, optional): anomaly
   * heuristics, last-activity days for score decay, last score-read
   * time for the revalidation flag, and the funding-cluster batch.
   * When given, the result carries `experimental`; when omitted,
   * `experimental` is undefined. Never affects any dimension, the
   * composite, the decision, or any live path.
   */
  experimentalInput?: TrustEngineExperimentalInput;
}

export function trustEngineFromWallet(
  h: HumanityResult,
  opts: TrustEngineWalletOptions = {},
): TrustEngineResult {
  const ageEvidence = opts.walletAgeEvidence;
  const walletAgeDays = ageEvidence !== undefined ? ageEvidence.ageDays : (opts.walletAgeDays ?? null);
  const walletAgeSource = ageEvidence?.source;
  const humanCheck = opts.humanCheck ?? null;
  const d = walletDimensions(h, walletAgeDays, { walletAgeSource, humanCheck, now: opts.now });
  const weights = liveTrustEngineWeights();
  const sybilConfig = loadSybilConfig();
  const composite = clamp100(
    d.reputation.score * weights.reputation +
      d.trust.score * weights.trust +
      d.sybilResistance.score * weights.sybilResistance,
  );
  return {
    method: "wallet",
    legacyScore: h.score,
    legacyVerifiedHuman: h.isVerified,
    legacyCommunityVerified: false,
    reputation: d.reputation,
    trust: d.trust,
    sybilResistance: d.sybilResistance,
    composite,
    deltaVsLegacy: Math.round((composite - h.score * 100) * 10) / 10,
    labels: [
      h.isVerified ? "verified-human-legacy" : "below-legacy-seal",
      d.sybilResistance.score >= sybilConfig.lowCostThreshold ? "multi-network-cost" : "low-sybil-cost",
      d.partial ? "partial-evidence" : "complete-evidence",
      d.age.unknown ? "wallet-age-unknown" : `wallet-age-${d.age.tier}`,
      humanCheckStatusLabel(humanCheck, opts.now),
      ...(d.noNativeBalance ? ["no-native-balance"] : []),
      // Calibration 2026-12-18, operationalised 2026-12-21: the
      // cheap seal (V1 0.548) meets bar A at sybil 63.6 once it is
      // 90+ days old, so "low-sybil-cost" misses it — but its V2
      // composite stays 59.7, below the old wallet's 88.8. A V1 seal
      // whose V2 composite is still below 60 is the cheap-seal
      // population the shadow must count before any bar-A talk.
      ...(h.isVerified && composite < 60 ? ["sealed-low-composite"] : []),
    ],
    version: TRUST_ENGINE_VERSION,
    partial: d.partial,
    // Phase 3 experimental signals (shadow only): present only when
    // the caller supplied experimentalInput. Never affects the
    // dimensions, composite, decision, or any live path above.
    experimental:
      opts.experimentalInput !== undefined
        ? computeExperimentalSignals(scoreToPct(h.score), opts.experimentalInput)
        : undefined,
    verification: evaluateVerificationV2({
      walletLinked: true,
      legacyScore: h.score,
      walletAgeDays,
      walletAgeSource,
      humanCheck,
      now: opts.now,
    }),
  };
}

/**
 * Same as trustEngineFromWallet, with the wallet-age signal made
 * explicit: `walletAgeDays` is days since the first-seen
 * transaction (null/undefined = unknown, capped, never fraud).
 * The age source itself (first-tx lookup) is NOT in this module —
 * the engine stays pure and makes no network calls. `source` is an
 * optional provenance label (e.g. "first-tx-lookup-multi-chain").
 */
export function trustEngineFromWalletWithAge(
  h: HumanityResult,
  walletAgeDays: WalletAgeDays,
  source?: string,
): TrustEngineResult {
  return trustEngineFromWallet(h, {
    walletAgeEvidence: source === undefined ? { ageDays: walletAgeDays } : { ageDays: walletAgeDays, source },
  });
}

export function trustEngineFromSocial(s: SocialScore, opts: TrustEngineSocialOptions = {}): TrustEngineResult {
  const d = socialDimensions(s);
  const weights = liveTrustEngineWeights();
  // Social composite is CAPPED AT 40, like the legacy social score:
  // the dimensions are 0–100 for display, but a social composite of
  // ~81 would otherwise outrank a verified wallet pass — the exact
  // cross-method confusion the Trust Engine must not create.
  const composite = Math.min(
    40,
    clamp100(
      d.reputation.score * weights.reputation +
        d.trust.score * weights.trust +
        d.sybilResistance.score * weights.sybilResistance,
    ),
  );
  const humanCheck = opts.humanCheck ?? null;
  const humanCheckLabel = humanCheckStatusLabel(humanCheck, opts.now);
  return {
    method: "social",
    legacyScore: s.score,
    legacyVerifiedHuman: false,
    legacyCommunityVerified: s.sealed,
    reputation: d.reputation,
    trust: d.trust,
    sybilResistance: d.sybilResistance,
    composite,
    deltaVsLegacy: Math.round((composite - s.score * 100) * 10) / 10,
    labels: [
      s.sealed ? "community-verified-legacy" : "below-social-seal",
      "social-only-never-verified-human",
      d.partial ? "partial-evidence" : "complete-evidence",
      humanCheckLabel,
    ],
    version: TRUST_ENGINE_VERSION,
    partial: d.partial,
    verification: evaluateVerificationV2({
      walletLinked: false,
      legacyScore: s.score,
      humanCheck,
      socialSealed: s.sealed,
      now: opts.now,
    }),
  };
}

export interface TrustEngineSocialOptions {
  /**
   * Human-check evidence (server-verified antibot challenge), if the
   * caller has it. Labelled input only — it never changes a
   * dimension score and never maps social to Verified Human.
   */
  humanCheck?: HumanCheckInput;
  /** Evaluation time for human-check expiry; defaults to now. */
  now?: Date | string;
}

// ---------------------------------------------------------------------------
// V2 verification decision — bar A (review §2.4, §5.1 criteria 1/3/7).
//
// The decision is a PURE function over labelled evidence. It is the
// ONLY place in V2 that names a "Verified Human" state, and it does
// so under bar A ONLY:
//
//   wallet linked AND on-chain score >= 50 AND a fresh human check
//   passed AND wallet first-seen age >= 90 days.
//
// Every other combination yields the honest lower state. Unknown
// age CAPS the decision (bar A cannot be met without proven age)
// and is never fraud. A revoked or expired human check, or an
// unlinked wallet, recomputes the state downward on the next
// evaluation — that recompute IS the revocation propagation at this
// layer (see `applyRevocation` and TRUST-ENGINE.md for the full
// path: dashboard, pass, credential minting, Discord role, API).
//
// NO WEIGHT WAS INVENTED HERE: the human check carries no numeric
// weight in any dimension (see the note in the module header). It
// gates the decision. That is why TRUST_ENGINE_VERSION is unchanged.
// ---------------------------------------------------------------------------

/**
 * Human-check evidence, as written by the server-verified antibot
 * route (P2) into the verification store (P1's `v2_verifications`).
 * This module never mints, verifies or stores it — it only consumes
 * the record. `lib/verification.ts` (P1) now exists: its reader maps
 * its rows to this type and calls `evaluateVerificationV2` — that is
 * the integration point (see TRUST-ENGINE.md). Until then, callers
 * build this type directly from whatever store they have.
 */
export interface HumanCheckEvidence {
  /** Antibot provider, e.g. "turnstile". */
  provider: string;
  /** When the challenge was passed (server time). */
  passedAt: Date | string;
  /**
   * When the passed check stops counting. Null means no expiry was
   * recorded — freshness then CANNOT be confirmed, so the check is
   * treated as not fresh (fail closed, status "unknown-expiry").
   */
  expiresAt: Date | string | null;
  /** True once the check has been revoked (abuse, unlink, re-check). */
  revoked?: boolean;
  revokeReason?: string | null;
}

/** `null` = no human check on record; `undefined` = caller did not ask. */
export type HumanCheckInput = HumanCheckEvidence | null | undefined;

/**
 * Wallet-age evidence as an EXPLICIT labelled input. The age itself
 * is the same optional first-tx signal the dimensions already take
 * (`walletAgeDays`); this wrapper only adds the provenance label so
 * the decision can name where the age came from (e.g. the
 * multi-chain first-tx lookup in `lib/wallet-age.ts`).
 */
export interface WalletAgeEvidence {
  ageDays: WalletAgeDays;
  /** Provenance label, e.g. "first-tx-lookup-multi-chain". */
  source?: string;
  /** Chains the lookup covered, e.g. ["ethereum","polygon","base"]. */
  chains?: string[];
}

export type HumanCheckStatus =
  | "fresh"
  | "missing"
  | "expired"
  | "revoked"
  | "not-yet-valid"
  | "unknown-expiry";

/** Parse a Date|string to ms, or null when unreadable. */
function toMs(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Freshness of a human-check record at `now`. Pure. Fail-closed:
 * anything unreadable, unexpired-unbounded, or in the future is
 * never "fresh".
 */
export function humanCheckStatus(
  input: HumanCheckInput,
  now: Date | string = new Date(),
): { status: HumanCheckStatus; detail: string } {
  if (input === null || input === undefined) {
    return { status: "missing", detail: "no human check on record" };
  }
  if (input.revoked) {
    return {
      status: "revoked",
      detail: `human check revoked${input.revokeReason ? ` (${input.revokeReason})` : ""} — a revoked check never counts`,
    };
  }
  const nowMs = toMs(now);
  const passedMs = toMs(input.passedAt);
  const expiresMs = toMs(input.expiresAt);
  if (nowMs === null || passedMs === null) {
    return { status: "missing", detail: "human-check evidence unreadable (bad dates) — treated as missing, never as passed" };
  }
  if (passedMs > nowMs) {
    return { status: "not-yet-valid", detail: "human check passedAt is in the future — cannot be valid yet" };
  }
  if (input.expiresAt === null || input.expiresAt === undefined || expiresMs === null) {
    return { status: "unknown-expiry", detail: "human check has no expiry recorded — freshness cannot be confirmed, treated as not fresh" };
  }
  if (nowMs >= expiresMs) {
    return { status: "expired", detail: `human check expired ${new Date(expiresMs).toISOString()} — re-check required` };
  }
  return {
    status: "fresh",
    detail: `human check passed (${input.provider}), valid until ${new Date(expiresMs).toISOString()}`,
  };
}

/** Machine-readable label for a human-check status (for `labels`). */
export function humanCheckStatusLabel(input: HumanCheckInput, now?: Date | string): string {
  return `human-check-${humanCheckStatus(input, now ?? new Date()).status}`;
}

export type VerificationStateId =
  | "account-verified"
  | "wallet-linked"
  | "human-check-passed"
  | "community-verified"
  | "verified-human";

/**
 * Confidence in the EVIDENCE CONJUNCTION, not in humanity.
 * Even "high" means "the bar-A evidence was presented" — never
 * "this is certainly one unique human". See `limits` on the
 * decision: every decision carries them.
 */
export type VerificationConfidence = "none" | "low" | "medium" | "high";

export type EvidenceStatus =
  | "contributed"
  | "missing"
  | "expired"
  | "revoked"
  | "below-bar"
  | "unknown"
  | "not-yet-valid";

export interface EvidenceContribution {
  /** Which input this line is about. */
  input: "wallet-linked" | "on-chain-score" | "human-check" | "wallet-age" | "social";
  status: EvidenceStatus;
  /** Plain words: what was seen, what is missing, and why. */
  detail: string;
}

export interface VerificationEvidenceV2 {
  /** A wallet is linked to the identity by signature. */
  walletLinked: boolean;
  /** Legacy on-chain score, 0–1 (the activity score, not humanity). */
  legacyScore: number;
  /** Days since the wallet's first-seen transaction; null = unknown. */
  walletAgeDays?: WalletAgeDays;
  /** Provenance label for the age, e.g. "first-tx-lookup-multi-chain". */
  walletAgeSource?: string;
  /** Human-check record, or null when none is on record. */
  humanCheck?: HumanCheckInput;
  /** Discord social seal held (Community Verified, low-value use). */
  socialSealed?: boolean;
  /** Evaluation time for expiry; defaults to now. Pass it in tests. */
  now?: Date | string;
}

export interface VerificationBarA {
  walletLinked: boolean;
  scoreAtLeast50: boolean;
  humanCheckFresh: boolean;
  walletAgeAtLeast90: boolean;
  met: boolean;
}

export interface VerificationDecisionV2 {
  /** Headline state — names the evidence, never more. */
  state: VerificationStateId;
  /** Short human label for the state, e.g. "Verified Human". */
  label: string;
  /** True ONLY when bar A is met. No other combination sets this. */
  verifiedHuman: boolean;
  /** Confidence in the evidence conjunction — never in humanity. */
  confidence: VerificationConfidence;
  /** Every input, with its status and a plain-words detail. */
  evidence: EvidenceContribution[];
  /** Bar A broken down, condition by condition. */
  barA: VerificationBarA;
  /** The human-check freshness that fed this decision. */
  humanCheckStatus: HumanCheckStatus;
  /** True when wallet age was known (proven), false when unknown. */
  walletAgeKnown: boolean;
  /**
   * Honest limits, ALWAYS present, even on "verified-human":
   * no output may claim absolute humanity or uniqueness.
   */
  limits: string[];
  /** Engine version that decided (weights unchanged → still v2). */
  version: typeof TRUST_ENGINE_VERSION;
  /** Plain-words note on what this decision is and is not. */
  note: string;
}

const VERIFICATION_LIMITS = [
  "Does not prove a unique human: a bought aged wallet plus a passed challenge can still meet bar A.",
  "A passed human check proves a browser session passed a vendor's checks at one moment — not humanity, not uniqueness.",
  "On-chain score is activity, not identity.",
] as const;

const VERIFICATION_LABELS: Record<VerificationStateId, string> = {
  "account-verified": "Account verified",
  "wallet-linked": "Wallet linked",
  "human-check-passed": "Human check passed",
  "community-verified": "Community Verified",
  "verified-human": "Verified Human",
};

/**
 * The V2 verification decision. Pure: no network, no DB, no clock
 * except the `now` the caller supplies (defaults to `new Date()`).
 * Deterministic for a fixed `now` — pass `now` in tests.
 *
 * Headline precedence (strongest evidence first):
 *   verified-human (bar A) → wallet-linked (wallet + score ≥ 50)
 *   → community-verified (social seal, no wallet at seal level)
 *   → wallet-linked (wallet below 50) → human-check-passed
 *   → account-verified.
 * The `evidence` array always names every input, so the headline
 * never hides a weaker leg.
 */
export function evaluateVerificationV2(evidence: VerificationEvidenceV2): VerificationDecisionV2 {
  const now = evidence.now ?? new Date();
  const walletLinked = evidence.walletLinked === true;
  const legacyScore = Number.isFinite(evidence.legacyScore) ? Math.max(0, Math.min(1, evidence.legacyScore)) : 0;
  const ageDays = evidence.walletAgeDays ?? null;
  const ageKnown = ageDays !== null && ageDays !== undefined && Number.isFinite(ageDays) && ageDays >= 0;
  const age = walletAgeTier(ageDays);
  const hc = humanCheckStatus(evidence.humanCheck ?? null, now);
  const humanCheckFresh = hc.status === "fresh";
  const scoreAtLeast50 = legacyScore >= VERIFIED_HUMAN_MIN_SCORE;
  const ageAtLeast90 = ageKnown && (ageDays as number) >= VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS;
  const socialSealed = evidence.socialSealed === true;

  const barA: VerificationBarA = {
    walletLinked,
    scoreAtLeast50,
    humanCheckFresh,
    walletAgeAtLeast90: ageAtLeast90,
    met: walletLinked && scoreAtLeast50 && humanCheckFresh && ageAtLeast90,
  };

  const ev: EvidenceContribution[] = [
    {
      input: "wallet-linked",
      status: walletLinked ? "contributed" : "missing",
      detail: walletLinked
        ? "wallet linked by signature — proves control of the key, not humanity"
        : "no wallet linked",
    },
    {
      input: "on-chain-score",
      status: !walletLinked ? "missing" : scoreAtLeast50 ? "contributed" : "below-bar",
      detail: !walletLinked
        ? "no wallet, so no on-chain score"
        : `on-chain activity score ${scoreToPct(legacyScore)}/100${scoreAtLeast50 ? " (at/above the 50 floor)" : " (below the 50 floor)"} — activity, not identity`,
    },
    {
      input: "human-check",
      status:
        hc.status === "fresh"
          ? "contributed"
          : hc.status === "missing"
            ? "missing"
            : hc.status === "expired"
              ? "expired"
              : hc.status === "revoked"
                ? "revoked"
                : hc.status === "not-yet-valid"
                  ? "not-yet-valid"
                  : "unknown",
      detail: hc.detail,
    },
    {
      input: "wallet-age",
      status: !walletLinked ? "missing" : !ageKnown ? "unknown" : ageAtLeast90 ? "contributed" : "below-bar",
      detail: !walletLinked
        ? "no wallet, so no wallet age"
        : !ageKnown
          ? `wallet age unknown${evidence.walletAgeSource ? ` (source: ${evidence.walletAgeSource})` : ""} — unknown age caps, never fraud; bar A needs proven age ≥ 90 days`
          : `wallet first seen ${ageDays} days ago (${age.tier}${evidence.walletAgeSource ? `, source: ${evidence.walletAgeSource}` : ""})${ageAtLeast90 ? " — meets the 90-day floor" : " — below the 90-day floor"}`,
    },
    {
      input: "social",
      status: socialSealed ? "contributed" : "missing",
      detail: socialSealed
        ? "Discord social seal held (Community Verified) — low-value use only, never Verified Human by itself"
        : "no social seal",
    },
  ];

  let state: VerificationStateId;
  let confidence: VerificationConfidence;
  if (barA.met) {
    state = "verified-human";
    confidence = "high";
  } else if (walletLinked && scoreAtLeast50) {
    state = "wallet-linked";
    confidence = "medium";
  } else if (socialSealed) {
    state = "community-verified";
    confidence = "low";
  } else if (walletLinked) {
    state = "wallet-linked";
    confidence = "low";
  } else if (humanCheckFresh) {
    state = "human-check-passed";
    confidence = "low";
  } else {
    state = "account-verified";
    confidence = "none";
  }

  return {
    state,
    label: VERIFICATION_LABELS[state],
    verifiedHuman: barA.met,
    confidence,
    evidence: ev,
    barA,
    humanCheckStatus: hc.status,
    walletAgeKnown: ageKnown,
    limits: [...VERIFICATION_LIMITS],
    version: TRUST_ENGINE_VERSION,
    note:
      state === "verified-human"
        ? "Bar A met: wallet linked, on-chain score ≥ 50, fresh human check, wallet age ≥ 90 days. This is evidence at a cost to fake — not proof of a unique human."
        : "Bar A not met — see evidence: each missing, expired, revoked, below-bar or unknown input is named above. The state names only the evidence actually held.",
  };
}

/**
 * Revocation events, applied PURELY to an evidence snapshot. The
 * caller re-evaluates with `evaluateVerificationV2` afterwards —
 * that re-evaluation IS the state drop. No DB write happens here;
 * the writer is P1's verification-state helper (see TRUST-ENGINE.md
 * for who owns each propagation step).
 */
export type RevocationEvent =
  | { kind: "human-check-revoked"; reason?: string }
  | { kind: "wallet-unlinked" }
  | { kind: "social-revoked"; reason?: string };

/** Pure: return the evidence as it stands AFTER the revocation event. */
export function applyRevocation(
  evidence: VerificationEvidenceV2,
  event: RevocationEvent,
): VerificationEvidenceV2 {
  switch (event.kind) {
    case "human-check-revoked": {
      const hc = evidence.humanCheck;
      if (hc === null || hc === undefined) return { ...evidence };
      return {
        ...evidence,
        humanCheck: { ...hc, revoked: true, revokeReason: event.reason ?? hc.revokeReason ?? null },
      };
    }
    case "wallet-unlinked":
      // Unlinking drops the wallet AND everything that depended on
      // it (score, age). The human check, if any, survives on its own.
      return { ...evidence, walletLinked: false, legacyScore: 0, walletAgeDays: null, walletAgeSource: undefined };
    case "social-revoked":
      return { ...evidence, socialSealed: false };
  }
}

/**
 * Feature flag for V2 DECISIONS. Default OFF: `SPIRALID_TRUST_V2_DECISIONS`
 * must be exactly "1" for any caller to consume a V2 decision as a
 * live seal. Shadow/parallel observation (`lib/trust-shadow.ts`,
 * `SPIRALID_TRUST_SHADOW`) is a separate flag and stays ON as today.
 * Rollback of a decision activation = unset the flag (or redeploy
 * the previous build): V1 never reads V2 output, so nothing written
 * by V2 needs undoing — V2 writes no seals anywhere.
 *
 * CALIBRATION 2026-12-18 (scripts/test-v2-calibration.ts,
 * TRUST-ENGINE.md "V2 calibration"): even with the flag ON, V2 may
 * make ONLY the validated, non-granting decisions listed in
 * `V2_ENABLED_DECISION_KINDS`. `decideVerificationV2` enforces
 * that: when bar A is met it returns null (the grant stays a V1/P1
 * decision — P1's `computeVerificationState` already owns bar A in
 * production), so a flag flip can never issue or upgrade a badge
 * and can never auto-elevate confidence above "medium". The pure
 * `evaluateVerificationV2` stays directly callable for tests,
 * shadow, and the opt-in experimental field.
 */
export function trustV2DecisionsEnabled(): boolean {
  return process.env.SPIRALID_TRUST_V2_DECISIONS === "1";
}

/**
 * The ONLY decisions V2 may make when the flag is ON. Each kind is
 * validated by the calibration matrix (scripts/test-v2-calibration.ts):
 *
 *  - "deny-bar-a": bar A not met → `verifiedHuman: false` and the
 *    honest lower state (wallet-linked / human-check-passed /
 *    account-verified). Validated on every matrix case where a leg
 *    is missing, expired, revoked, below the floor, or unknown.
 *  - "confidence-label": the evidence-conjunction confidence
 *    (none/low/medium) carried by a decided decision. Never "high":
 *    high rides on bar A, which V2 never grants, so a gated
 *    decision can never auto-elevate confidence.
 *  - "walletless-state": the descriptive state for an account
 *    without a wallet — human-check-passed / community-verified /
 *    account-verified. Validated on the Google/passkey-only and
 *    social-only matrix cases. These name evidence; they are not
 *    badges.
 *  - "revocation-drop": re-evaluation after `applyRevocation`
 *    drops the state (revoked human check, unlinked wallet, revoked
 *    social seal). Validated on the revocation matrix cases.
 */
export const V2_ENABLED_DECISION_KINDS = [
  "deny-bar-a",
  "confidence-label",
  "walletless-state",
  "revocation-drop",
] as const;
export type V2EnabledDecisionKind = (typeof V2_ENABLED_DECISION_KINDS)[number];

/**
 * Decisions that stay in SHADOW — V2 must not make them even with
 * the flag ON, because the calibration matrix shows the evidence
 * is insufficient (see TRUST-ENGINE.md "V2 calibration" for the
 * objective missing evidence per kind):
 *
 *  - "grant-verified-human": bar A met → `verifiedHuman: true`.
 *    NOT enabled: a cheap-seal wallet (V1 0.548, sybil 58.6,
 *    low-sybil-cost) meets bar A once it is 90+ days old and passes
 *    a human check, so bar A alone does not fix the cheap seal; and
 *    no real-traffic FP/FN rate for bar A has been measured yet.
 *    P1 already owns the live bar-A decision in production.
 *  - "sybil-threshold-block": blocking or downgrading on
 *    sybilResistance < 60. The 60 threshold is uncalibrated on real
 *    traffic (no shadow FP/FN rate yet).
 *  - "age-floor-calibration": treating the 90-day floor as a
 *    calibrated cutoff. 90 days is the review's recommendation, not
 *    a measured optimum.
 *  - "burst-abuse-detection": detecting abuse/burst patterns across
 *    identities. V2 is pure per-identity and has no cross-identity
 *    state — a burst of identical cheap profiles is invisible to it.
 */
export const V2_SHADOW_ONLY_DECISION_KINDS = [
  "grant-verified-human",
  "sybil-threshold-block",
  "age-floor-calibration",
  "burst-abuse-detection",
] as const;
export type V2ShadowOnlyDecisionKind = (typeof V2_SHADOW_ONLY_DECISION_KINDS)[number];

export type ValidatedDecisionStatus = "decided" | "flag-off" | "grant-not-enabled";

export interface ValidatedDecision {
  status: ValidatedDecisionStatus;
  /**
   * The V2 decision, only when `status === "decided"`. Null both
   * when the flag is off and when the decision would grant a badge
   * — in both cases the caller keeps the V1/P1 state.
   */
  decision: VerificationDecisionV2 | null;
  /** Plain-words reason, for logs and for the caller to surface. */
  reason: string;
}

/**
 * Gated decision for callers: the validated V2 decision, or null
 * with a reason when V2 must not decide. Flag OFF → "flag-off".
 * Bar A met → "grant-not-enabled" (granting Verified Human is a
 * shadow-only decision; P1 owns the live bar-A decision). Anything
 * else with the flag ON → "decided" (deny-bar-a / walletless-state /
 * confidence-label / revocation-drop). A decided decision never has
 * `verifiedHuman: true` and never carries confidence "high".
 */
export function decideVerificationV2Validated(
  evidence: VerificationEvidenceV2,
): ValidatedDecision {
  if (!trustV2DecisionsEnabled()) {
    return {
      status: "flag-off",
      decision: null,
      reason: "SPIRALID_TRUST_V2_DECISIONS is not '1' — V1 keeps deciding",
    };
  }
  const decision = evaluateVerificationV2(evidence);
  if (decision.verifiedHuman) {
    return {
      status: "grant-not-enabled",
      decision: null,
      reason:
        "bar A met, but granting Verified Human is NOT an enabled V2 decision (shadow only) — caller keeps the V1/P1 state",
    };
  }
  return {
    status: "decided",
    decision,
    reason: "validated non-granting V2 decision (deny-bar-a / walletless-state / confidence-label)",
  };
}

/**
 * Gated decision for callers: returns the V2 decision only when the
 * flag is ON AND the decision is one of the validated, non-granting
 * kinds (see `decideVerificationV2Validated`). Returns null when the
 * flag is off (caller keeps the V1 state) AND when the decision
 * would grant Verified Human (the grant stays a V1/P1 decision).
 * The pure `evaluateVerificationV2` stays directly callable for
 * tests, shadow, and the opt-in experimental field.
 */
export function decideVerificationV2(evidence: VerificationEvidenceV2): VerificationDecisionV2 | null {
  return decideVerificationV2Validated(evidence).decision;
}
