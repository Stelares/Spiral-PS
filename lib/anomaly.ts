import { PASS_REVALIDATION_DAYS, passNeedsRevalidation } from "./pass";
import { loadSybilConfig, SYBIL_CONFIG_DEFAULTS } from "./sybil-config";

/**
 * Anomaly heuristics + score decay — SHADOW ONLY, never a decision.
 *
 * Phase 3 (2026-12-26, local only): three pure anomaly detectors
 * and a pure score-decay computation, computed ALONGSIDE V1 from
 * existing signals plus optional inputs. They return flags/scores
 * only. They never change a seal, a stored score, an API response,
 * or any live decision path — V1 remains the only decision.
 *
 * Every function here is PURE and DETERMINISTIC: no network, no DB,
 * no clock except the `nowMs` the caller supplies (defaults to
 * `Date.now()`). Same inputs → same outputs, so the detectors are
 * testable with synthetic inputs and safe to run in the shadow.
 *
 * Honest limits, stated up front:
 *  - (a) Activity spike needs first-activity AND last-activity
 *    inputs. First activity has a source (`lib/wallet-age.ts`,
 *    first-tx lookup); LAST activity has NO source today —
 *    `lib/score.ts` only reads txCount/balance via public RPC, it
 *    never reads a transaction list. Until a history source exists,
 *    callers pass null and the detector returns "unknown, no flag"
 *    (never a false accusation from missing data).
 *  - (b) Gas-pattern change and (c) bridge-only withdrawal need a
 *    transaction-history / indexer source that DOES NOT EXIST yet
 *    in this codebase. The detectors are implemented purely over
 *    an explicit input shape, with synthetic tests only — there is
 *    NO live wiring. Wiring them to real data is blocked on the
 *    indexer (see "Blocked / pending" in TRUST-ENGINE.md).
 *  - A flag is a shadow observation, not evidence of abuse: a
 *    dormant wallet that wakes up, a gas-price regime change, or
 *    heavy bridge use all have legitimate explanations. No flag
 *    here may ever auto-penalise, auto-revoke, or auto-block.
 */

/** One heuristic's verdict. Always returned, flagged or not, so a
 *  caller can tell "checked, nothing found" apart from "no data". */
export interface AnomalyFlag {
  /** Stable machine-readable id, e.g. "activity-spike-after-inactivity". */
  id: string;
  /** True when the heuristic fired. */
  raised: boolean;
  /** 0–100 anomaly sub-score (higher = more anomalous). 0 when not
   *  raised or when the data was unknown. */
  subScore: number;
  /** Plain-words reason: what was seen, or why nothing was decided. */
  reason: string;
  /** False when the inputs needed to decide were unknown — the
   *  detector abstained instead of guessing. */
  dataKnown: boolean;
}

// ---------------------------------------------------------------------------
// (a) Sudden activity spike after long inactivity
// ---------------------------------------------------------------------------

/** Wallet dormant for at least this long before the recent window
 *  counts as "long inactivity". 180 days: a wallet asleep for half
 *  a year that suddenly transacts is worth observing; shorter gaps
 *  are ordinary (people come back after a few months). */
export const ACTIVITY_SPIKE_MIN_DORMANT_DAYS = SYBIL_CONFIG_DEFAULTS.spikeMinDormantDays;
/** Minimum transactions inside the recent window for a spike. */
export const ACTIVITY_SPIKE_MIN_RECENT_TX = SYBIL_CONFIG_DEFAULTS.spikeMinRecentTx;
/** Length of the recent window in days when the caller omits it. */
export const ACTIVITY_SPIKE_DEFAULT_WINDOW_DAYS = SYBIL_CONFIG_DEFAULTS.spikeWindowDays;

export interface ActivitySpikeInput {
  /**
   * Days of NO on-chain activity immediately before the recent
   * window (gap between the previous transaction and the burst).
   * null = unknown — there is NO live source for this today
   * (`lib/score.ts` reads txCount/balance only; `lib/wallet-age.ts`
   * gives first activity, not last). Unknown abstains, never flags.
   */
  dormantDaysBeforeWindow: number | null;
  /** Transactions inside the recent window; null = unknown. */
  recentTxCount: number | null;
  /** Length of the recent window in days (default 30). */
  windowDays?: number;
  /** Optional context: wallet age in days (first activity, the
   *  `lib/wallet-age.ts` source). Named in the reason only. */
  walletAgeDays?: number | null;
}

/**
 * Pure: did a long-dormant wallet suddenly transact?
 * Flag = dormant >= 180 days before the window AND >= 5 txs in the
 * window. Sub-score grows with the dormancy and the burst size:
 * 50 base + up to 25 for dormancy (1 pt per 12 days over the
 * floor) + up to 25 for burst size (1 pt per tx over the floor),
 * capped at 100. Unknown inputs → not raised, sub-score 0.
 */
export function detectActivitySpike(input: ActivitySpikeInput): AnomalyFlag {
  const id = "activity-spike-after-inactivity";
  const dormant = input.dormantDaysBeforeWindow;
  const recent = input.recentTxCount;
  const config = loadSybilConfig();
  const windowDays = input.windowDays ?? config.spikeWindowDays;
  if (dormant === null || dormant === undefined || !Number.isFinite(dormant)) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason:
        "activity spike: unknown — no last-activity source exists yet (lib/score.ts reads txCount/balance only), so dormancy cannot be measured and nothing is flagged",
      dataKnown: false,
    };
  }
  if (recent === null || recent === undefined || !Number.isFinite(recent)) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason: `activity spike: unknown — recent transaction count not supplied (dormant ${Math.floor(dormant)} days before the window)`,
      dataKnown: false,
    };
  }
  const ageNote =
    input.walletAgeDays !== null && input.walletAgeDays !== undefined && Number.isFinite(input.walletAgeDays)
      ? `; wallet first seen ${Math.floor(input.walletAgeDays)} days ago`
      : "";
  if (dormant < config.spikeMinDormantDays || recent < config.spikeMinRecentTx) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason: `activity spike: not raised — dormant ${Math.floor(dormant)} days (floor ${config.spikeMinDormantDays}), ${Math.floor(recent)} txs in the last ${windowDays} days (floor ${config.spikeMinRecentTx})${ageNote}`,
      dataKnown: true,
    };
  }
  const subScore = Math.min(
    100,
    Math.round(
      50 +
        Math.min(25, (dormant - config.spikeMinDormantDays) / 12) +
        Math.min(25, recent - config.spikeMinRecentTx),
    ),
  );
  return {
    id,
    raised: true,
    subScore,
    reason: `activity spike: wallet dormant ${Math.floor(dormant)} days, then ${Math.floor(recent)} txs in the last ${windowDays} days${ageNote} — sudden activity after long inactivity (shadow observation only, not evidence of abuse)`,
    dataKnown: true,
  };
}

// ---------------------------------------------------------------------------
// (b) Abrupt gas-pattern change
// ---------------------------------------------------------------------------

/**
 * Gas-price distribution summary for one period. This is the INPUT
 * SHAPE the detector needs — there is NO live source for it today:
 * no module in this codebase reads per-transaction gas prices, so
 * no caller can fill this in from production data yet. The
 * detector is pure and tested synthetically; live wiring is blocked
 * on a transaction-history / indexer source.
 */
export interface GasPeriodSummary {
  /** Mean gas price (gwei) in this period; null = unknown. */
  meanGwei: number | null;
  /** Std dev of gas price (gwei) in this period; null = unknown. */
  stdGwei?: number | null;
  /** Transactions sampled in this period. */
  txCount?: number | null;
}

/** Minimum txs sampled per period before a shift is trusted. */
export const GAS_PATTERN_MIN_TX_PER_PERIOD = SYBIL_CONFIG_DEFAULTS.gasMinTxPerPeriod;
/** Mean gas price must move by at least this factor to count as abrupt. */
export const GAS_PATTERN_MIN_RATIO = SYBIL_CONFIG_DEFAULTS.gasMinRatio;

export interface GasPatternInput {
  baseline: GasPeriodSummary;
  recent: GasPeriodSummary;
}

/**
 * Pure: did the wallet's gas-price behaviour change abruptly?
 * Flag = both periods sampled (>= 5 txs each), both means known and
 * positive, and recent mean is >= 3x or <= 1/3x the baseline mean.
 * A network-wide gas regime change moves EVERYONE's mean, so this
 * flag alone never proves anything about one wallet — it is a
 * shadow observation that only gains meaning compared against the
 * network baseline (which does not exist yet either). Sub-score
 * grows with the log of the ratio: 50 base + up to 50 for a 30x
 * move, capped at 100. Unknown inputs → not raised, sub-score 0.
 */
export function detectGasPatternChange(input: GasPatternInput): AnomalyFlag {
  const id = "abrupt-gas-pattern-change";
  const config = loadSybilConfig();
  const b = input.baseline;
  const r = input.recent;
  const bMean = b.meanGwei;
  const rMean = r.meanGwei;
  const bTx = b.txCount ?? null;
  const rTx = r.txCount ?? null;
  if (
    bMean === null || bMean === undefined || !Number.isFinite(bMean) || bMean <= 0 ||
    rMean === null || rMean === undefined || !Number.isFinite(rMean) || rMean <= 0
  ) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason:
        "gas-pattern change: unknown — no gas-price history source exists yet (no module reads per-transaction gas prices), so no baseline/recent mean can be computed",
      dataKnown: false,
    };
  }
  if (
    (bTx !== null && bTx !== undefined && bTx < config.gasMinTxPerPeriod) ||
    (rTx !== null && rTx !== undefined && rTx < config.gasMinTxPerPeriod)
  ) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason: `gas-pattern change: unknown — too few sampled transactions per period (baseline ${bTx ?? "unknown"}, recent ${rTx ?? "unknown"}, need >= ${config.gasMinTxPerPeriod} each)`,
      dataKnown: false,
    };
  }
  const ratio = rMean / bMean;
  const direction = ratio >= 1 ? "rose" : "fell";
  const magnitude = ratio >= 1 ? ratio : 1 / ratio;
  if (magnitude < config.gasMinRatio) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason: `gas-pattern change: not raised — mean gas price moved ${direction} ${magnitude.toFixed(2)}x (baseline ${bMean} gwei → recent ${rMean} gwei, floor ${config.gasMinRatio}x)`,
      dataKnown: true,
    };
  }
  const subScore = Math.min(100, Math.round(50 + (Math.log(magnitude) / Math.log(30)) * 50));
  return {
    id,
    raised: true,
    subScore,
    reason: `gas-pattern change: mean gas price ${direction} ${magnitude.toFixed(1)}x (baseline ${bMean} gwei → recent ${rMean} gwei) — abrupt shift vs the wallet's own baseline; a network-wide gas regime change moves everyone, so this alone proves nothing about one wallet (shadow observation only)`,
    dataKnown: true,
  };
}

// ---------------------------------------------------------------------------
// (c) Bridge-only withdrawal usage
// ---------------------------------------------------------------------------

/**
 * Bridge/withdrawal usage summary. INPUT SHAPE only — there is NO
 * live source for it today: no module reads per-transaction
 * destinations, so no caller can tell which txs went through a
 * bridge or withdrawal contract yet. Pure detector + synthetic
 * tests only; live wiring is blocked on a transaction-history /
 * indexer source. "Known bridge/withdrawal contracts" means a
 * curated list the indexer would match against — the list itself
 * does not exist yet either.
 */
export interface BridgeUsageSummary {
  /** Total transactions in the observed window; null = unknown. */
  totalTxCount: number | null;
  /** Of those, txs whose destination is a known bridge/withdrawal contract. */
  bridgeTxCount: number | null;
  /** How many distinct known bridge/withdrawal contracts were matched. */
  knownBridgeContractsMatched?: number | null;
}

/** Minimum txs in the window before a share is trusted. */
export const BRIDGE_USAGE_MIN_TX = SYBIL_CONFIG_DEFAULTS.bridgeMinTx;
/** Share of txs via bridges/withdrawals that counts as "bridge-only". */
export const BRIDGE_USAGE_MIN_SHARE = SYBIL_CONFIG_DEFAULTS.bridgeMinShare;

/**
 * Pure: is the wallet used (almost) only to withdraw via bridges?
 * Flag = >= 5 txs in the window AND >= 80% of them to known
 * bridge/withdrawal contracts. A wallet that only ever bridges out
 * looks like a pass-through / drain wallet rather than a wallet
 * somebody lives in — but legitimate users bridge heavily too
 * (moving funds between chains), so this is a shadow observation,
 * never a penalty. Sub-score = the bridge share scaled 0–100,
 * floored at 50 when raised (an 80% share is already notable).
 * Unknown inputs → not raised, sub-score 0.
 */
export function detectBridgeOnlyUsage(input: BridgeUsageSummary): AnomalyFlag {
  const id = "bridge-only-withdrawal-usage";
  const config = loadSybilConfig();
  const total = input.totalTxCount;
  const bridge = input.bridgeTxCount;
  if (
    total === null || total === undefined || !Number.isFinite(total) ||
    bridge === null || bridge === undefined || !Number.isFinite(bridge)
  ) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason:
        "bridge-only usage: unknown — no per-transaction destination source exists yet (no module reads tx destinations), so the bridge share cannot be computed",
      dataKnown: false,
    };
  }
  if (total < config.bridgeMinTx) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason: `bridge-only usage: not raised — only ${Math.floor(total)} txs in the window (need >= ${config.bridgeMinTx} to judge a share)`,
      dataKnown: true,
    };
  }
  const share = Math.max(0, Math.min(1, bridge / total));
  if (share < config.bridgeMinShare) {
    return {
      id,
      raised: false,
      subScore: 0,
      reason: `bridge-only usage: not raised — ${Math.floor(bridge)}/${Math.floor(total)} txs (${Math.round(share * 100)}%) via bridges/withdrawals (floor ${Math.round(config.bridgeMinShare * 100)}%)`,
      dataKnown: true,
    };
  }
  const contracts =
    input.knownBridgeContractsMatched !== null &&
    input.knownBridgeContractsMatched !== undefined &&
    Number.isFinite(input.knownBridgeContractsMatched)
      ? ` across ${Math.floor(input.knownBridgeContractsMatched)} known bridge/withdrawal contract(s)`
      : "";
  return {
    id,
    raised: true,
    subScore: Math.max(50, Math.round(share * 100)),
    reason: `bridge-only usage: ${Math.floor(bridge)}/${Math.floor(total)} txs (${Math.round(share * 100)}%) via bridges/withdrawals${contracts} — wallet looks like a pass-through/drain wallet, but heavy bridging is also legitimate (moving funds between chains), so this is a shadow observation only`,
    dataKnown: true,
  };
}

// ---------------------------------------------------------------------------
// Aggregator
// ---------------------------------------------------------------------------

/** All three heuristic inputs, each optional — omit what the caller
 *  cannot supply; an omitted heuristic abstains (dataKnown false),
 *  it never flags on missing data. */
export interface AnomalyInput {
  activitySpike?: ActivitySpikeInput;
  gasPattern?: GasPatternInput;
  bridgeUsage?: BridgeUsageSummary;
}

export interface AnomalyReport {
  flags: AnomalyFlag[];
  /** Highest sub-score among RAISED flags; 0 when none raised. */
  anomalyScore: number;
  /** True when at least one heuristic raised. */
  anyRaised: boolean;
}

/**
 * Pure: run every supplied heuristic and summarise. Deterministic.
 * Heuristics not supplied are reported as unknown (dataKnown
 * false), so the caller can see what was checked and what was not.
 */
export function detectAnomalies(input: AnomalyInput = {}): AnomalyReport {
  const flags: AnomalyFlag[] = [
    input.activitySpike !== undefined
      ? detectActivitySpike(input.activitySpike)
      : {
          id: "activity-spike-after-inactivity",
          raised: false,
          subScore: 0,
          reason: "activity spike: not supplied — no first/last-activity inputs were given",
          dataKnown: false,
        },
    input.gasPattern !== undefined
      ? detectGasPatternChange(input.gasPattern)
      : {
          id: "abrupt-gas-pattern-change",
          raised: false,
          subScore: 0,
          reason: "gas-pattern change: not supplied — no gas-price history inputs were given",
          dataKnown: false,
        },
    input.bridgeUsage !== undefined
      ? detectBridgeOnlyUsage(input.bridgeUsage)
      : {
          id: "bridge-only-withdrawal-usage",
          raised: false,
          subScore: 0,
          reason: "bridge-only usage: not supplied — no bridge-usage inputs were given",
          dataKnown: false,
        },
  ];
  const raised = flags.filter((f) => f.raised);
  return {
    flags,
    anomalyScore: raised.length === 0 ? 0 : Math.max(...raised.map((f) => f.subScore)),
    anyRaised: raised.length > 0,
  };
}

// ---------------------------------------------------------------------------
// Score decay — computed/display field ONLY
// ---------------------------------------------------------------------------

/**
 * Score decay (Phase 3): a wallet whose on-chain activity has gone
 * stale slowly loses DISPLAYED score — the stored/live V1 score
 * NEVER changes, no seal is EVER auto-revoked, and no API response
 * changes. The decayed score is a shadow/experimental field only,
 * shown next to the live score so a stale high score reads as
 * stale, and so the owner sees a reason to Recheck.
 *
 * Shape: no decay inside a grace period, then a slow linear decay
 * down to a floor. The constants are deliberately gentle — decay
 * is a staleness display, not a punishment:
 *  - grace 30 days (a month of quiet is normal),
 *  - 0.2% per day after grace (100 days quiet ≈ −14%),
 *  - floor 0.5 (a stale wallet keeps at least half its displayed
 *    score — decay never zeroes a history).
 * Unknown last activity → NO decay (factor 1): unknown is not
 * stale, it is unmeasured.
 */
export const SCORE_DECAY_GRACE_DAYS = SYBIL_CONFIG_DEFAULTS.decayGraceDays;
export const SCORE_DECAY_PER_DAY = SYBIL_CONFIG_DEFAULTS.decayPerDay;
export const SCORE_DECAY_FLOOR = SYBIL_CONFIG_DEFAULTS.decayFloor;

export interface DecayedScore {
  /** Live V1 score, 0–100, unchanged (echoed for comparison). */
  liveScore: number;
  /** Decayed score, 0–100, one decimal — display only. */
  decayedScore: number;
  /** Multiplier applied (1 = no decay). */
  decayFactor: number;
  /** Days since last activity; null = unknown (no decay applied). */
  daysSinceLastActivity: number | null;
  /** True when any decay was applied. */
  decayed: boolean;
  /** Plain-words reason. */
  reason: string;
}

/**
 * Pure: apply score decay to a 0–100 score. Deterministic.
 * `daysSinceLastActivity` null/unknown → no decay. Negative or
 * non-finite days are treated as unknown (fail safe, no decay).
 */
export function applyScoreDecay(
  scorePct: number,
  daysSinceLastActivity: number | null | undefined,
): DecayedScore {
  const live = Math.max(0, Math.min(100, Number.isFinite(scorePct) ? scorePct : 0));
  if (
    daysSinceLastActivity === null ||
    daysSinceLastActivity === undefined ||
    !Number.isFinite(daysSinceLastActivity) ||
    daysSinceLastActivity < 0
  ) {
    return {
      liveScore: Math.round(live * 10) / 10,
      decayedScore: Math.round(live * 10) / 10,
      decayFactor: 1,
      daysSinceLastActivity: null,
      decayed: false,
      reason: "score decay: not applied — last activity unknown (no history source yet), so staleness cannot be measured",
    };
  }
  const days = Math.floor(daysSinceLastActivity);
  const config = loadSybilConfig();
  if (days <= config.decayGraceDays) {
    return {
      liveScore: Math.round(live * 10) / 10,
      decayedScore: Math.round(live * 10) / 10,
      decayFactor: 1,
      daysSinceLastActivity: days,
      decayed: false,
      reason: `score decay: not applied — last activity ${days} days ago, inside the ${config.decayGraceDays}-day grace period`,
    };
  }
  const factor = Math.max(
    config.decayFloor,
    1 - (days - config.decayGraceDays) * config.decayPerDay,
  );
  const decayed = Math.round(live * factor * 10) / 10;
  return {
    liveScore: Math.round(live * 10) / 10,
    decayedScore: decayed,
    decayFactor: Math.round(factor * 1000) / 1000,
    daysSinceLastActivity: days,
    decayed: true,
    reason: `score decay: applied — last activity ${days} days ago (${days - config.decayGraceDays} days past the ${config.decayGraceDays}-day grace), factor ${Math.round(factor * 1000) / 1000} (floor ${config.decayFloor}); display only — the stored/live score and the seal are unchanged`,
  };
}

// ---------------------------------------------------------------------------
// Revalidation (1-click) — reuses the EXISTING 90-day flag
// ---------------------------------------------------------------------------

/**
 * Revalidation status for the shadow/experimental return. This
 * REUSES the existing flag — `PASS_REVALIDATION_DAYS` (90) and
 * `passNeedsRevalidation()` from `lib/pass.ts` — it does not invent
 * a new threshold and does not change any live behaviour.
 *
 * The 1-click revalidation flow is the EXISTING one: POST
 * `/api/pass/recheck` (already live; re-reads the score and refreshes
 * `score_updated_at`, which clears `needsRevalidation`). This
 * helper only EXPOSES the flag next to the decayed score so the
 * shadow can say "stale AND due a recheck" — it performs no
 * revalidation itself and never revokes anything.
 */
export interface RevalidationStatus {
  /** True when the last score read is older than PASS_REVALIDATION_DAYS. */
  needsRevalidation: boolean;
  /** The existing threshold, in days (90) — echoed, not redefined. */
  revalidationDays: number;
  /** The existing recheck endpoint the UI already calls. */
  recheckEndpoint: "/api/pass/recheck";
  /** Plain-words reason. */
  reason: string;
}

/**
 * Pure: revalidation status from the pass's last score-read time.
 * `scoreUpdatedAt` null/unreadable → needs revalidation (fail
 * closed on the nudge — the seal still stands; only the nudge
 * shows). `nowMs` defaults to Date.now(); pass it in tests.
 */
export function revalidationStatus(
  scoreUpdatedAt: Date | string | null | undefined,
  nowMs = Date.now(),
): RevalidationStatus {
  const needs = passNeedsRevalidation(scoreUpdatedAt, nowMs);
  return {
    needsRevalidation: needs,
    revalidationDays: PASS_REVALIDATION_DAYS,
    recheckEndpoint: "/api/pass/recheck",
    reason: needs
      ? `revalidation due — last score read is older than ${PASS_REVALIDATION_DAYS} days (or unknown); 1-click recheck: POST /api/pass/recheck (existing endpoint, unchanged). Decay never auto-revokes the seal.`
      : `revalidation not due — last score read is within ${PASS_REVALIDATION_DAYS} days`,
  };
}
