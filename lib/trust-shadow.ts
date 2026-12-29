import type { Pool } from "pg";
import type { HumanityResult } from "./score";
import type { SocialScore } from "./social";
import {
  trustEngineFromSocial,
  trustEngineFromWallet,
  type HumanCheckInput,
  type TrustEngineExperimentalInput,
  type TrustEngineResult,
} from "./trust-engine";
import { lookupWalletAgeDays, lookupWalletAgeDaysMultiChain } from "./wallet-age";
import {
  fetchSolanaShadowSignal,
  isSolanaAddress,
  solanaShadowObservation,
  type SolanaShadowObservation,
  type SolanaShadowSignal,
} from "./adapters/solana";
import { createAlchemyHistoryProvider } from "./history/alchemy";
import {
  fetchHistoryFeatures,
  historyFeaturesToExperimentalInput,
  type DerivedHistoryFeatures,
  type HistoryProvider,
} from "./history-provider";
import { isAddress } from "./address";
import { maskSensitiveInText } from "./mask";

/**
 * Trust Engine V2 — SHADOW MODE (live in production, decides NOTHING).
 *
 * On a real verification the caller computes V2 alongside V1 and
 * records the comparison here. V1 remains the ONLY decision for
 * seals, eligibility, Verified Human, the public API's
 * `verifiedHuman`, Discord grants, and every V1 contract. Nothing
 * in this module can change a seal, a score, or a response — it only
 * observes and, when the caller asks, shapes an extra experimental
 * field for the response.
 *
 * Privacy (deliberate, minimal):
 *  - The shadow row stores NO wallet address, NO pass id, NO
 *    Discord id, NO IP, NO fingerprint — only the numeric V1/V2
 *    comparison, the age tier, generic labels, and the observation
 *    source ("web" vs "discord"). Rows are aggregate statistics,
 *    not per-user records; they cannot be joined back to a person
 *    from this table alone.
 *  - No new data retention beyond this one additive table
 *    (`v2_trust_shadow`, CREATE TABLE IF NOT EXISTS in lib/db.ts).
 *  - No wallet contents beyond what V1 already reads (txCount /
 *    balance per network); the wallet-age lookup reuses the same
 *    public Ethereum RPCs and the same address V1 already scored.
 *
 * Kill switch: set `SPIRALID_TRUST_SHADOW=0` and no row is written
 * and no age lookup runs (default is ON — shadow is the point of
 * this deployment). Removing the call sites reverts to V1-only with
 * zero data impact, since V1 never reads this table.
 */

export const TRUST_SHADOW_VERSION = "trust-shadow-v1" as const;

/** Flag-off kill switch. Default ON; `SPIRALID_TRUST_SHADOW=0` disables. */
export function trustShadowEnabled(): boolean {
  return process.env.SPIRALID_TRUST_SHADOW !== "0";
}

export interface TrustShadowRow {
  /** Where the observation came from: the web verify/recheck flow or the Discord /verify flow. Aggregate metadata only. */
  source: TrustShadowSource;
  /** "wallet" for a wallet verification, "social" for a no-wallet
   *  Discord verification (2026-12-21 — social observations were
   *  unmeasured before; their legacy score is on the 0–0.40 social
   *  scale, so aggregates must be read split by method). */
  method: "wallet" | "social";
  legacyScore: number;
  /** Holds the legacy seal for its method: Verified Human (wallet)
   *  or Community Verified (social). Split by method before reading
   *  this as a seal count — see `byMethod` in the metrics. */
  legacyVerified: boolean;
  v2Composite: number;
  v2Reputation: number;
  v2Trust: number;
  v2Sybil: number;
  deltaVsLegacy: number;
  /** "unknown" | "new" | "established" | "mature" | "veteran" — tier only, never a date.
   *  "social" for social rows (wallet age does not apply to them). */
  walletAgeTier: string;
  walletAgeKnown: boolean;
  partial: boolean;
  /** Generic engine labels only (e.g. "low-sybil-cost"), comma-joined. */
  labels: string;
  /**
   * Human-check evidence coverage (V2 decision input, P3): true when
   * the caller supplied a human-check record for this observation
   * (fresh, expired, revoked or not-yet-valid — any record counts
   * as "known"; missing means the caller had no record to report).
   * Never a provider name, token, or timestamp — aggregate only.
   */
  humanCheckKnown: boolean;
  /** True when the supplied human-check record was fresh at decision time. */
  humanCheckFresh: boolean;
  /** Engine version that computed this row (e.g. "trust-engine-v2.1").
   *  Rows from before a weight change stay labelled with their own
   *  version, so calibration never silently mixes two engines. */
  engineVersion: string;
  /**
   * Phase 8 — Solana shadow observation (aggregate numbers only,
   * never the address). All null/false when no Solana address was
   * supplied for this observation. `solanaShadowPoints` is the
   * what-if at the memo's suggested cap 18 — a calibration number,
   * never a live contribution.
   */
  solanaObserved: boolean;
  solanaTxCount: number | null;
  solanaAgeDays: number | null;
  solanaShadowPoints: number | null;
}

/** Observation source. "web" = /api/auth/verify + /api/pass/recheck; "discord" = the bot's /verify live re-read. */
export type TrustShadowSource = "web" | "discord";

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Pure: build the aggregate-only shadow row from a V2 result. No I/O.
 *  Works for wallet AND social results: a social row records method
 *  "social", legacyVerified = the Community Verified seal, tier
 *  "social" (wallet age does not apply), and the social legacy score
 *  on its own 0–0.40 scale — read aggregates split by method. */
export function shadowRowFromTrustEngine(
  v2: TrustEngineResult,
  source: TrustShadowSource = "web",
): TrustShadowRow {
  const isSocial = v2.method === "social";
  const ageLabel = isSocial
    ? "social"
    : (v2.labels.find((l) => l.startsWith("wallet-age-")) ?? "wallet-age-unknown").replace(
        "wallet-age-",
        "",
      );
  return {
    source,
    method: v2.method === "social" ? "social" : "wallet",
    legacyScore: round1(v2.legacyScore * 100) / 100,
    legacyVerified: v2.legacyVerifiedHuman || v2.legacyCommunityVerified,
    v2Composite: v2.composite,
    v2Reputation: v2.reputation.score,
    v2Trust: v2.trust.score,
    v2Sybil: v2.sybilResistance.score,
    deltaVsLegacy: v2.deltaVsLegacy,
    walletAgeTier: ageLabel,
    walletAgeKnown: !isSocial && !v2.labels.includes("wallet-age-unknown"),
    partial: v2.partial,
    labels: v2.labels.join(","),
    humanCheckKnown: v2.verification.humanCheckStatus !== "missing",
    humanCheckFresh: v2.verification.humanCheckStatus === "fresh",
    engineVersion: v2.version,
    // Phase 8 — Solana shadow observation rides on the V2 result
    // (attached by recordTrustShadow, never computed by the
    // engine). Defaults: nothing observed for this row.
    solanaObserved: v2.solanaShadow?.observed ?? false,
    solanaTxCount: v2.solanaShadow?.txCount ?? null,
    solanaAgeDays: v2.solanaShadow?.walletAgeDays ?? null,
    solanaShadowPoints: v2.solanaShadow?.shadowPoints ?? null,
  };
}

/**
 * Compute V2 for a live HumanityResult and record the shadow row.
 * Never throws and never blocks the caller's decision: every failure
 * (flag off, DB down, age lookup timeout) degrades to "no row" and a
 * console warning. The returned V2 result is for the caller's
 * optional experimental field only — never for a decision.
 *
 * `agePromise` (optional): a `lookupWalletAgeDays` call the caller
 * started in parallel with the V1 score read, so the age lookup
 * hides inside the score latency instead of adding to it. When it
 * does not resolve within `ageBudgetMs`, age stays unknown (the
 * safe, capped default).
 */
export async function recordTrustShadow(
  db: Pool | null,
  live: HumanityResult,
  opts: {
    agePromise?: Promise<number | null>;
    ageBudgetMs?: number;
    /** Observation source; "web" by default, "discord" for the bot's /verify live re-read. */
    source?: TrustShadowSource;
    /**
     * Human-check evidence for this identity, when the caller has
     * it (P2's route / P1's verification-state helper). Optional:
     * when absent the row records humanCheckKnown=false — the
     * coverage rate then measures how much of real traffic carries
     * the new evidence, it does not block the row.
     */
    humanCheck?: HumanCheckInput;
    /** Evaluation time for human-check expiry; defaults to now. */
    now?: Date | string;
    /**
     * Phase 3 experimental inputs (SHADOW ONLY, optional): anomaly
     * heuristics, last-activity days for score decay, last
     * score-read time for the revalidation flag, and the
     * funding-cluster batch. Forwarded to `trustEngineFromWallet`;
     * the computed signals ride on the returned V2 result's
     * `experimental` field. They are NOT persisted to
     * `v2_trust_shadow` — that table has no columns for them, and
     * adding columns is a DDL change for a later step (the row
     * stays aggregate-only; the cluster flag carries hashes only).
     * No caller supplies this yet: the gas/bridge/cluster inputs
     * have no live source (no tx-history/indexer), and last
     * activity is unread from lib/score.ts — see lib/anomaly.ts.
     * An explicit input here wins over the `experimental`
     * auto-build below.
     */
    experimentalInput?: TrustEngineExperimentalInput;
    /**
     * Phase 6 — opt in to the experimental auto-build (default
     * false; call sites pass true explicitly). When true and no
     * explicit `experimentalInput` was given, the experimental
     * input is built from ONLY what is actually known at this call
     * site: the resolved wallet age feeds the activity-spike
     * context, `scoreUpdatedAt` feeds the revalidation flag, and
     * everything else is unknown — dormant/recent activity have NO
     * live source (the spike detector abstains, never flags),
     * gasPattern and bridgeUsage are OMITTED (no tx-history /
     * indexer source), daysSinceLastActivity is null (no source,
     * so no decay), and cluster is OMITTED (no batch/funding
     * source). The computed signals ride on the returned V2
     * result's `experimental` field and are logged as ONE aggregate
     * console line (see below) — never an address, pass id,
     * Discord id, wallet, exact score, or payload.
     */
    experimental?: boolean;
    /**
     * Last score-read time for the experimental revalidation flag
     * (pass `score_updated_at` / `v2_users.updated_at`). Only read
     * when `experimental` is true. Null/unknown → revalidation due
     * (fail closed on the nudge only — the seal still stands).
     */
    scoreUpdatedAt?: Date | string | null;
    /**
     * Phase 7 — wallet address for the history-derived
     * experimental signals. Only read when `experimental` is
     * true. When present, the shadow attempts the default
     * Alchemy history provider (key from
     * `SPIRALID_ALCHEMY_API_KEY`) within `historyBudgetMs` and
     * derives the anomaly/decay inputs from the fetched history
     * instead of abstaining. When the key is absent the provider
     * is unavailable and NOTHING is fetched — the auto-build
     * below runs exactly as before (all unknown, never a flag).
     * A slow or failing history fetch degrades to the same
     * auto-build, never to a blocked verification. The history
     * attempt never changes the V1 score, the V2 composite, a
     * seal, or the shadow row — it only fills in experimental
     * inputs that were unknown before.
     */
    historyAddress?: string;
    /** History provider override (tests inject a fixture
     *  provider here; production uses the Alchemy default). */
    historyProvider?: HistoryProvider;
    /** Budget for the history fetch (default 5 s). */
    historyBudgetMs?: number;
    /**
     * Phase 8 — Solana address for the shadow-only read. Only
     * read when supplied: the address is used once for the
     * Alchemy Solana shadow fetch and is NEVER stored, logged,
     * or returned — only the aggregate observation (counts / age
     * / what-if points) lands in the row, the log line, and the
     * attached `v2.solanaShadow`. When the key is absent, the
     * address is invalid, or the fetch fails/times out, the
     * observation is "not observed" and nothing changes. The
     * read never changes the V1 score, the V2 composite, a seal,
     * or the shadow row's legacy fields — it only fills in the
     * Solana columns.
     */
    solanaAddress?: string;
    /** Shadow reader override (tests inject a stub reader here;
     *  production uses the Alchemy reader). */
    solanaReader?: (address: string) => Promise<SolanaShadowSignal>;
    /** Budget for the Solana shadow fetch (default 5 s). */
    solanaBudgetMs?: number;
  } = {},
): Promise<TrustEngineResult | null> {
  try {
    if (!trustShadowEnabled()) return null;
    // Phase 7 history fetch (shadow only): start it BEFORE the
    // age wait so it runs in parallel with the age lookup instead
    // of adding to the latency. It only starts when the caller
    // opted into the experimental signals AND passed a wallet
    // address AND the provider is available (key configured).
    // Without a key this is a synchronous no-op.
    let historyPromise: Promise<DerivedHistoryFeatures | null> | null = null;
    if (opts.experimental === true && opts.historyAddress !== undefined && isAddress(opts.historyAddress)) {
      const historyProvider = opts.historyProvider ?? createAlchemyHistoryProvider();
      if (historyProvider.available()) {
        historyPromise = fetchHistoryFeatures(historyProvider, opts.historyAddress).catch(() => null);
      }
    }
    // Phase 8 Solana shadow read (shadow only): start it BEFORE
    // the age wait so it runs in parallel with the age/history
    // lookups instead of adding to the latency. It only starts
    // when the caller supplied a Solana address; an invalid
    // address records an unobserved observation immediately and
    // fetches nothing. Without a key the reader throws at once
    // and the observation degrades to unobserved below.
    let solanaPromise: Promise<SolanaShadowSignal> | null = null;
    let solanaObservation: SolanaShadowObservation | null = null;
    if (opts.solanaAddress !== undefined) {
      if (!isSolanaAddress(opts.solanaAddress)) {
        solanaObservation = solanaShadowObservation(
          undefined,
          "Solana shadow skipped — invalid Solana address supplied",
        );
      } else {
        const reader = opts.solanaReader ?? fetchSolanaShadowSignal;
        solanaPromise = reader(opts.solanaAddress);
      }
    }
    let walletAgeDays: number | null = null;
    if (opts.agePromise) {
      // Budget AFTER the V1 score read: the lookup already ran in
      // parallel with the score, so 5 s here covers a ~6–7 s total
      // lookup. On expiry age stays unknown (safe, capped default).
      const budgetMs = opts.ageBudgetMs ?? 5_000;
      walletAgeDays = await Promise.race([
        opts.agePromise.catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs)),
      ]);
    }
    // Phase 7 history result (shadow only): the fetch ran in
    // parallel above; wait for it only up to the budget. A
    // timeout, a failed fetch, or unavailable features degrade
    // to the auto-build below — the history attempt can only
    // fill in unknown inputs, never block or change anything.
    let historyFeatures: DerivedHistoryFeatures | null = null;
    if (historyPromise !== null) {
      const historyBudgetMs = opts.historyBudgetMs ?? 5_000;
      historyFeatures = await Promise.race([
        historyPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), historyBudgetMs)),
      ]);
    }
    // Phase 8 Solana shadow result (shadow only): the fetch ran
    // in parallel above; wait for it only up to the budget. A
    // timeout, a failed fetch, or an unavailable reader degrades
    // to the unobserved observation — the attempt can only fill
    // in the Solana columns, never block or change anything.
    if (solanaPromise !== null) {
      const solanaBudgetMs = opts.solanaBudgetMs ?? 5_000;
      let failureReason: string | null = null;
      const signal = await Promise.race([
        solanaPromise.catch((error: unknown) => {
          failureReason = maskSensitiveInText(error instanceof Error ? error.message : String(error));
          return null;
        }),
        new Promise<null>((resolve) =>
          setTimeout(() => {
            failureReason = "Solana shadow read timed out (not observed)";
            resolve(null);
          }, solanaBudgetMs),
        ),
      ]);
      solanaObservation =
        signal === null
          ? solanaShadowObservation(
              undefined,
              failureReason ?? "Solana shadow read failed (not observed)",
            )
          : solanaShadowObservation(signal);
    }
    // Phase 6 experimental auto-build (see the `experimental` opt
    // above): only what is actually known. An explicit
    // `experimentalInput` wins — the auto-build only fills the gap
    // when the caller opted in without supplying one.
    // Phase 7: when history was fetched successfully, the
    // auto-build is built FROM the derived features (spike /
    // gas / bridge / last-activity now measured instead of
    // unknown); when the fetch failed or the provider was
    // unavailable, the auto-build is exactly the Phase 6 one
    // (all unknown, detectors abstain, no decay, cluster null).
    const historyInput =
      historyFeatures !== null && historyFeatures.available
        ? historyFeaturesToExperimentalInput(historyFeatures, {
            scoreUpdatedAt: opts.scoreUpdatedAt ?? null,
            walletAgeDays,
          })
        : undefined;
    const experimentalInput =
      opts.experimentalInput ??
      (opts.experimental === true
        ? (historyInput ?? {
            anomaly: {
              activitySpike: {
                dormantDaysBeforeWindow: null,
                recentTxCount: null,
                walletAgeDays,
              },
            },
            daysSinceLastActivity: null,
            scoreUpdatedAt: opts.scoreUpdatedAt ?? null,
          })
        : undefined);
    const v2 = trustEngineFromWallet(live, {
      walletAgeDays,
      humanCheck: opts.humanCheck ?? null,
      now: opts.now,
      experimentalInput,
    });
    // Phase 8: attach the Solana shadow observation to the returned
    // result when one was attempted — the engine never computes it,
    // and the row builder (`shadowRowFromTrustEngine`) and the
    // experimental response field read it from here. Attached only
    // when the caller supplied a Solana address, so existing
    // callers see a byte-identical V2 result.
    if (solanaObservation !== null) {
      v2.solanaShadow = solanaObservation;
    }
    // Exactly ONE aggregate log line per observation that computed
    // experimental signals — counts and booleans only, never an
    // address, pass id, Discord id, wallet, exact score, or
    // payload. The Solana observation is "not live, 0 points"
    // until the adapter goes live (Phase 4, Dev decision); when a
    // Solana address was supplied the line also carries the
    // observed shadow numbers (counts/age/what-if only). The base
    // line is byte-identical when no Solana address was supplied.
    if (v2.experimental !== undefined) {
      const exp = v2.experimental;
      const solana = v2.solanaShadow ?? solanaShadowObservation();
      const solanaExtra =
        opts.solanaAddress === undefined
          ? ""
          : ` solanaObserved=${solana.observed} solanaTxCount=${solana.txCount ?? "null"} solanaAgeDays=${solana.walletAgeDays ?? "null"} solanaShadowPoints=${solana.shadowPoints ?? "null"}`;
      console.info(
        `[trust-shadow] experimental source=${opts.source ?? "web"} ` +
          `anomaliesRaised=${exp.anomalies.anyRaised} anomalyScore=${exp.anomalies.anomalyScore} ` +
          `decayed=${exp.decayedScore.decayed} decayFactor=${exp.decayedScore.decayFactor} ` +
          `revalidationDue=${exp.revalidation.needsRevalidation} ` +
          `cluster=${exp.clusterFlag === null ? "null" : "risk"} ` +
          `solanaLive=${solana.live} solanaPoints=${solana.points}${solanaExtra}`,
      );
    }
    if (db) {
      await insertShadowRow(db, shadowRowFromTrustEngine(v2, opts.source ?? "web"));
    }
    return v2;
  } catch (error) {
    console.warn("[trust-shadow] failed (non-fatal)", maskSensitiveInText(error instanceof Error ? error.message : String(error)));
    return null;
  }
}

/** Shared insert for wallet and social shadow rows. Best-effort:
 *  a failed insert only warns — the caller's V1 decision never
 *  depends on the shadow table. `engine_version` is the LAST
 *  parameter on purpose: the existing positional checks on the
 *  human-check columns (params 13/14) stay valid, and the Solana
 *  shadow columns sit at params 16–19 (before it). */
async function insertShadowRow(db: Pool, row: TrustShadowRow): Promise<void> {
  await db
    .query(
      `INSERT INTO v2_trust_shadow
         (source, method, legacy_score, legacy_verified, v2_composite, v2_reputation,
          v2_trust, v2_sybil, delta_vs_legacy, wallet_age_tier, wallet_age_known,
          partial, labels, human_check_known, human_check_fresh,
          solana_observed, solana_tx_count, solana_age_days, solana_shadow_points,
          engine_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [
        row.source,
        row.method,
        row.legacyScore,
        row.legacyVerified,
        row.v2Composite,
        row.v2Reputation,
        row.v2Trust,
        row.v2Sybil,
        row.deltaVsLegacy,
        row.walletAgeTier,
        row.walletAgeKnown,
        row.partial,
        row.labels,
        row.humanCheckKnown,
        row.humanCheckFresh,
        row.solanaObserved,
        row.solanaTxCount,
        row.solanaAgeDays,
        row.solanaShadowPoints,
        row.engineVersion,
      ],
    )
    .catch((error: unknown) => {
      console.warn("[trust-shadow] insert failed (non-fatal)", maskSensitiveInText(error instanceof Error ? error.message : String(error)));
    });
}

/**
 * Compute V2 for a live SOCIAL (no-wallet) verification and record
 * the shadow row. Same contract as `recordTrustShadow`: never
 * throws, never blocks the caller's decision, aggregate-only.
 * Social rows are the wallet-free path's observations — without
 * them the "walletless-state" decision kind (an enabled V2
 * decision) could never be calibrated, because the wallet-free
 * path is the primary growth path and its traffic would be
 * invisible to the shadow. The Discord /verify social flow calls
 * this; the web has no social verify of its own.
 */
export async function recordTrustShadowSocial(
  db: Pool | null,
  social: SocialScore,
  opts: {
    /** Observation source; "discord" for the bot's /verify social flow. */
    source?: TrustShadowSource;
    humanCheck?: HumanCheckInput;
    /** Evaluation time for human-check expiry; defaults to now. */
    now?: Date | string;
  } = {},
): Promise<TrustEngineResult | null> {
  try {
    if (!trustShadowEnabled()) return null;
    const v2 = trustEngineFromSocial(social, {
      humanCheck: opts.humanCheck ?? null,
      now: opts.now,
    });
    if (db) {
      await insertShadowRow(db, shadowRowFromTrustEngine(v2, opts.source ?? "discord"));
    }
    return v2;
  } catch (error) {
    console.warn("[trust-shadow] social failed (non-fatal)", maskSensitiveInText(error instanceof Error ? error.message : String(error)));
    return null;
  }
}

/**
 * Start a wallet-age lookup in parallel with the V1 score read.
 * Multi-chain by default (earliest first activity across Ethereum,
 * Polygon, Base, Arbitrum, Optimism) — pass `{ multiChain: false }`
 * for the Ethereum-only baseline. Never throws.
 */
export function startWalletAgeLookup(
  address: string,
  opts: { multiChain?: boolean } = {},
): Promise<number | null> {
  const multiChain = opts.multiChain ?? true;
  return (multiChain ? lookupWalletAgeDaysMultiChain(address) : lookupWalletAgeDays(address)).catch(() => null);
}

/**
 * The experimental opt-in response field. Additive only, clearly
 * labelled: it NEVER changes `score`, `isVerified`, or any seal.
 * The caller includes it only when the user explicitly opted in.
 * When the shadow recorded a Solana observation (the caller
 * supplied a Solana address), it rides along as `solanaShadow`
 * — the same aggregate observation as the row, still `live:
 * false`, `points: 0`, never a decision input.
 */
export function experimentalTrustV2Field(v2: TrustEngineResult): Record<string, unknown> {
  return {
    experimental: true,
    version: v2.version,
    method: v2.method,
    reputation: v2.reputation.score,
    trust: v2.trust.score,
    sybilResistance: v2.sybilResistance.score,
    composite: v2.composite,
    deltaVsLegacy: v2.deltaVsLegacy,
    labels: v2.labels,
    walletAgeTier: v2.labels.find((l) => l.startsWith("wallet-age-")) ?? "wallet-age-unknown",
    partial: v2.partial,
    ...(v2.solanaShadow !== undefined ? { solanaShadow: v2.solanaShadow } : {}),
    // Funding-cluster flag (Area 2, shadow-only): present only
    // when the caller computed experimental signals with a cluster
    // batch — no live caller does yet, so this field is normally
    // absent. Hashes and counts only; the note carries the
    // CEX hot-wallet caveat in plain words, because a shared
    // funder is NOT proof of Sybil. Flag only, never a penalty,
    // never a score or seal input.
    ...(v2.experimental?.clusterFlag
      ? {
          cluster: {
            sharedFunderWith: v2.experimental.clusterFlag.size,
            risk: v2.experimental.clusterFlag.risk,
            fundingSourceHash: v2.experimental.clusterFlag.fundingSourceHash,
            note:
              `Shared funder with ${v2.experimental.clusterFlag.size} wallets — flag only, not a penalty. ` +
              "A shared funder is not proof of Sybil: a centralised-exchange hot wallet funds unrelated users the same way.",
          },
        }
      : {}),
    note: "Experimental Trust Engine v2 preview — does not affect your score, seal, or eligibility. V1 remains the only decision.",
  };
}

/** Aggregate-only summary over the shadow table (counts and means, no rows).
 *  Headline counts mix wallet and social rows: `sealedV1` means "holds
 *  the legacy seal for its method" (Verified Human for wallet,
 *  Community Verified for social). Read the by-method split in
 *  `trustShadowMetrics` before quoting a seal count. */
export async function trustShadowSummary(db: Pool): Promise<{
  rows: number;
  sealedV1: number;
  lowSybilCost: number;
  /** Sealed by V1 AND flagged low-sybil-cost by V2 — the FP/FN watch number. */
  sealedLowSybil: number;
  /** Sealed by V1 AND V2 composite below 60 (wallet only) — the
   *  cheap-seal population the 60 sybil line misses once the wallet
   *  is 90+ days old (calibration 2026-12-18). */
  sealedLowComposite: number;
  /** Rows labelled no-native-balance (wallet only) — wallets that
   *  transact but hold no native balance on any read mainnet. */
  noNativeBalance: number;
  meanDelta: number | null;
  meanComposite: number | null;
  ageKnown: number;
  /** Share of rows whose wallet age was known — the age-source coverage. */
  walletAgeKnownRate: number | null;
  humanCheckKnown: number;
  /** Share of rows that carried a human-check record — the new-evidence coverage. */
  humanCheckKnownRate: number | null;
  humanCheckFresh: number;
} | null> {
  try {
    const { rows } = await db.query<{
      rows: string;
      sealed_v1: string;
      low_sybil: string;
      sealed_low_sybil: string;
      sealed_low_composite: string;
      no_native_balance: string;
      mean_delta: string | null;
      mean_composite: string | null;
      age_known: string;
      human_check_known: string;
      human_check_fresh: string;
    }>(
      `SELECT COUNT(*) AS rows,
              COUNT(*) FILTER (WHERE legacy_verified) AS sealed_v1,
              COUNT(*) FILTER (WHERE labels LIKE '%low-sybil-cost%') AS low_sybil,
              COUNT(*) FILTER (WHERE legacy_verified AND labels LIKE '%low-sybil-cost%') AS sealed_low_sybil,
              COUNT(*) FILTER (WHERE legacy_verified AND labels LIKE '%sealed-low-composite%') AS sealed_low_composite,
              COUNT(*) FILTER (WHERE labels LIKE '%no-native-balance%') AS no_native_balance,
              AVG(delta_vs_legacy) AS mean_delta,
              AVG(v2_composite) AS mean_composite,
              COUNT(*) FILTER (WHERE wallet_age_known) AS age_known,
              COUNT(*) FILTER (WHERE human_check_known) AS human_check_known,
              COUNT(*) FILTER (WHERE human_check_fresh) AS human_check_fresh
       FROM v2_trust_shadow`,
    );
    const r = rows[0];
    if (!r) return null;
    const total = Number(r.rows);
    return {
      rows: total,
      sealedV1: Number(r.sealed_v1),
      lowSybilCost: Number(r.low_sybil),
      sealedLowSybil: Number(r.sealed_low_sybil),
      sealedLowComposite: Number(r.sealed_low_composite),
      noNativeBalance: Number(r.no_native_balance),
      meanDelta: r.mean_delta === null ? null : Number(r.mean_delta),
      meanComposite: r.mean_composite === null ? null : Number(r.mean_composite),
      ageKnown: Number(r.age_known),
      walletAgeKnownRate: total === 0 ? null : Number(r.age_known) / total,
      humanCheckKnown: Number(r.human_check_known),
      humanCheckKnownRate: total === 0 ? null : Number(r.human_check_known) / total,
      humanCheckFresh: Number(r.human_check_fresh),
    };
  } catch {
    return null;
  }
}

export interface TrustShadowMetrics {
  rows: number;
  sealedV1: number;
  lowSybilCost: number;
  /** Sealed by V1 AND flagged low-sybil-cost by V2 — the FP/FN watch number. */
  sealedLowSybil: number;
  /** Sealed by V1 AND V2 composite below 60 (wallet only). */
  sealedLowComposite: number;
  /** Rows labelled no-native-balance (wallet only). */
  noNativeBalance: number;
  meanDelta: number | null;
  meanComposite: number | null;
  ageKnown: number;
  /** Share of rows whose wallet age was known — the age-source coverage. */
  ageKnownRate: number | null;
  /** Share of rows that carried a human-check record — the new-evidence coverage. */
  humanCheckKnownRate: number | null;
  humanCheckKnown: number;
  humanCheckFresh: number;
  byTier: Array<{ tier: string; rows: number; meanComposite: number | null; sealedV1: number }>;
  bySource: Array<{ source: string; rows: number; ageKnown: number }>;
  /** Wallet vs social rows. Wallet and social legacy scores live on
   *  different scales (0–1 vs 0–0.40) — never average them together;
   *  the readiness verdict reads the wallet split. */
  byMethod: Array<{ method: string; rows: number; sealedV1: number; meanComposite: number | null }>;
  /** Rows per engine version — calibration must never silently mix
   *  two engines after a weight change. */
  byVersion: Array<{ version: string; rows: number }>;
}

/**
 * Full shadow metrics for the activation decision: the same
 * aggregate counts as the summary, plus the sealed-but-cheap
 * count, the wallet-age coverage rate, and breakdowns by age tier
 * and by observation source (web vs Discord). Aggregate SQL only —
 * no individual rows ever leave the table.
 */
export async function trustShadowMetrics(db: Pool): Promise<TrustShadowMetrics | null> {
  try {
    const [agg, tiers, sources, methods, versions] = await Promise.all([
      db.query<{
        rows: string;
        sealed_v1: string;
        low_sybil: string;
        sealed_low_sybil: string;
        sealed_low_composite: string;
        no_native_balance: string;
        mean_delta: string | null;
        mean_composite: string | null;
        age_known: string;
        human_check_known: string;
        human_check_fresh: string;
      }>(
        `SELECT COUNT(*) AS rows,
                COUNT(*) FILTER (WHERE legacy_verified) AS sealed_v1,
                COUNT(*) FILTER (WHERE labels LIKE '%low-sybil-cost%') AS low_sybil,
                COUNT(*) FILTER (WHERE legacy_verified AND labels LIKE '%low-sybil-cost%') AS sealed_low_sybil,
                COUNT(*) FILTER (WHERE legacy_verified AND labels LIKE '%sealed-low-composite%') AS sealed_low_composite,
                COUNT(*) FILTER (WHERE labels LIKE '%no-native-balance%') AS no_native_balance,
                AVG(delta_vs_legacy) AS mean_delta,
                AVG(v2_composite) AS mean_composite,
                COUNT(*) FILTER (WHERE wallet_age_known) AS age_known,
                COUNT(*) FILTER (WHERE human_check_known) AS human_check_known,
                COUNT(*) FILTER (WHERE human_check_fresh) AS human_check_fresh
         FROM v2_trust_shadow`,
      ),
      db.query<{
        tier: string;
        rows: string;
        mean_composite: string | null;
        sealed_v1: string;
      }>(
        `SELECT wallet_age_tier AS tier, COUNT(*) AS rows,
                AVG(v2_composite) AS mean_composite,
                COUNT(*) FILTER (WHERE legacy_verified) AS sealed_v1
         FROM v2_trust_shadow GROUP BY wallet_age_tier ORDER BY rows DESC`,
      ),
      db.query<{ source: string; rows: string; age_known: string }>(
        `SELECT source, COUNT(*) AS rows,
                COUNT(*) FILTER (WHERE wallet_age_known) AS age_known
         FROM v2_trust_shadow GROUP BY source ORDER BY rows DESC`,
      ),
      db.query<{
        method: string;
        rows: string;
        sealed_v1: string;
        mean_composite: string | null;
      }>(
        `SELECT method, COUNT(*) AS rows,
                COUNT(*) FILTER (WHERE legacy_verified) AS sealed_v1,
                AVG(v2_composite) AS mean_composite
         FROM v2_trust_shadow GROUP BY method ORDER BY rows DESC`,
      ),
      db.query<{ version: string; rows: string }>(
        `SELECT COALESCE(engine_version, 'unknown') AS version, COUNT(*) AS rows
         FROM v2_trust_shadow GROUP BY engine_version ORDER BY rows DESC`,
      ),
    ]);
    const r = agg.rows[0];
    if (!r) return null;
    const total = Number(r.rows);
    return {
      rows: total,
      sealedV1: Number(r.sealed_v1),
      lowSybilCost: Number(r.low_sybil),
      sealedLowSybil: Number(r.sealed_low_sybil),
      sealedLowComposite: Number(r.sealed_low_composite),
      noNativeBalance: Number(r.no_native_balance),
      meanDelta: r.mean_delta === null ? null : Number(r.mean_delta),
      meanComposite: r.mean_composite === null ? null : Number(r.mean_composite),
      ageKnown: Number(r.age_known),
      ageKnownRate: total === 0 ? null : Number(r.age_known) / total,
      humanCheckKnown: Number(r.human_check_known),
      humanCheckKnownRate: total === 0 ? null : Number(r.human_check_known) / total,
      humanCheckFresh: Number(r.human_check_fresh),
      byTier: tiers.rows.map((t) => ({
        tier: t.tier,
        rows: Number(t.rows),
        meanComposite: t.mean_composite === null ? null : Number(t.mean_composite),
        sealedV1: Number(t.sealed_v1),
      })),
      bySource: sources.rows.map((s) => ({
        source: s.source,
        rows: Number(s.rows),
        ageKnown: Number(s.age_known),
      })),
      byMethod: methods.rows.map((m) => ({
        method: m.method,
        rows: Number(m.rows),
        sealedV1: Number(m.sealed_v1),
        meanComposite: m.mean_composite === null ? null : Number(m.mean_composite),
      })),
      byVersion: versions.rows.map((v) => ({
        version: v.version,
        rows: Number(v.rows),
      })),
    };
  } catch {
    return null;
  }
}

/* ---------------- calibration readiness report ----------------
 *
 * Pure formatter over `TrustShadowMetrics` — no DB, no network, so
 * it is unit-tested without DATABASE_URL. The CLI thin wrapper is
 * scripts/report-trust-shadow.ts.
 *
 * The readiness bar is the one the 2026-12-18 review set for ANY
 * activation talk: at least 100 real wallet shadow rows, at least
 * 30 of them sealed. Wallet rows only — social rows live on a
 * different score scale (0–0.40) and calibrate the walletless
 * states, not bar A. READY means "there is enough data to measure
 * false positives/negatives", never "V2 may decide": the flag and
 * the decision allowlist still gate everything.
 */

/** Minimum real wallet shadow rows before activation is even discussed. */
export const SHADOW_CALIBRATION_MIN_ROWS = 100;
/** Minimum sealed wallet shadow rows (the sealed population is what FP/FN is measured on). */
export const SHADOW_CALIBRATION_MIN_SEALED = 30;

export interface ShadowReadiness {
  ready: boolean;
  walletRows: number;
  walletSealed: number;
  /** Plain-words reasons when not ready (empty when ready). */
  blockers: string[];
}

export function shadowReadiness(metrics: TrustShadowMetrics | null): ShadowReadiness {
  if (!metrics) {
    return { ready: false, walletRows: 0, walletSealed: 0, blockers: ["no shadow data could be read"] };
  }
  const wallet = metrics.byMethod.find((m) => m.method === "wallet");
  const walletRows = wallet?.rows ?? metrics.rows;
  const walletSealed = wallet?.sealedV1 ?? metrics.sealedV1;
  const blockers: string[] = [];
  if (walletRows < SHADOW_CALIBRATION_MIN_ROWS) {
    blockers.push(
      `only ${walletRows}/${SHADOW_CALIBRATION_MIN_ROWS} wallet shadow rows — need ${SHADOW_CALIBRATION_MIN_ROWS - walletRows} more`,
    );
  }
  if (walletSealed < SHADOW_CALIBRATION_MIN_SEALED) {
    blockers.push(
      `only ${walletSealed}/${SHADOW_CALIBRATION_MIN_SEALED} sealed wallet rows — need ${SHADOW_CALIBRATION_MIN_SEALED - walletSealed} more`,
    );
  }
  return { ready: blockers.length === 0, walletRows, walletSealed, blockers };
}

const pct = (rate: number | null): string => (rate === null ? "n/a" : `${(rate * 100).toFixed(1)}%`);
const num = (n: number | null): string => (n === null ? "n/a" : String(n));

/** Plain-text calibration report for the activation conversation. */
export function formatTrustShadowReport(metrics: TrustShadowMetrics | null, now = new Date()): string {
  if (!metrics) {
    return [
      "Spiral Trust Engine V2 — shadow calibration report",
      `Generated: ${now.toISOString()}`,
      "",
      "READINESS: UNAVAILABLE — the shadow table could not be read (no rows or DB unreachable).",
      "No activation talk is possible without data.",
    ].join("\n");
  }
  const readiness = shadowReadiness(metrics);
  const social = metrics.byMethod.find((m) => m.method === "social");
  const lines: string[] = [
    "Spiral Trust Engine V2 — shadow calibration report",
    `Generated: ${now.toISOString()}`,
    "",
    readiness.ready
      ? `READINESS: READY TO MEASURE — ${readiness.walletRows} wallet rows, ${readiness.walletSealed} sealed.`
      : `READINESS: NOT READY — ${readiness.blockers.join("; ")}.`,
    "READY means there is enough data to measure false positives/negatives.",
    "It does NOT mean V2 may decide anything: the flag stays off and V1 still decides.",
    "",
    "Headline (all methods — wallet and social scores live on different scales, read them split below)",
    `  rows: ${metrics.rows} (wallet ${readiness.walletRows}, social ${social?.rows ?? 0})`,
    `  sealed (legacy seal for the method): ${metrics.sealedV1} (wallet ${readiness.walletSealed}, social ${social?.sealedV1 ?? 0})`,
    `  mean V2 composite: ${num(metrics.meanComposite)} | mean delta vs legacy: ${num(metrics.meanDelta)}`,
    "",
    "Cheap-seal watch (wallet only — the 2026-12-18 audit finding)",
    `  sealed AND low-sybil-cost (sybil < 60): ${metrics.sealedLowSybil} of ${readiness.walletSealed} sealed`,
    `  sealed AND V2 composite < 60: ${metrics.sealedLowComposite} of ${readiness.walletSealed} sealed`,
    `  rows with no native balance: ${metrics.noNativeBalance}`,
    "",
    "Coverage (what the shadow actually observes)",
    `  wallet age known: ${pct(metrics.ageKnownRate)} (${metrics.ageKnown}/${metrics.rows})`,
    `  human check known: ${pct(metrics.humanCheckKnownRate)} (${metrics.humanCheckKnown}/${metrics.rows})`,
    `  human check fresh: ${metrics.humanCheckFresh}/${metrics.rows}`,
    "",
    "By method",
    ...metrics.byMethod.map(
      (m) => `  ${m.method}: ${m.rows} rows, ${m.sealedV1} sealed, mean composite ${num(m.meanComposite)}`,
    ),
    "",
    "By wallet-age tier",
    ...metrics.byTier.map(
      (t) => `  ${t.tier}: ${t.rows} rows, ${t.sealedV1} sealed, mean composite ${num(t.meanComposite)}`,
    ),
    "",
    "By source",
    ...metrics.bySource.map((s) => `  ${s.source}: ${s.rows} rows, age known ${s.ageKnown}`),
    "",
    "By engine version (rows must not silently mix two engines)",
    ...metrics.byVersion.map((v) => `  ${v.version}: ${v.rows} rows`),
    "",
    "What this report does NOT say: no row here identifies a person (aggregate only),",
    "and no number here grants, denies or changes a seal. V2 is shadow-only until Dev",
    "approves an activation with measured FP/FN rates — this report is the measurement.",
  ];
  return lines.join("\n");
}
