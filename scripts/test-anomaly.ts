/**
 * Phase 3 anomaly heuristics + score decay tests (pure, synthetic).
 * No network, no DB. The gas-pattern and bridge detectors have no
 * live data source yet (no tx-history/indexer), so these are
 * synthetic-input tests of the pure detectors only.
 * Run: bun scripts/test-anomaly.ts
 */
import {
  applyScoreDecay,
  detectActivitySpike,
  detectAnomalies,
  detectBridgeOnlyUsage,
  detectGasPatternChange,
  revalidationStatus,
  SCORE_DECAY_FLOOR,
  SCORE_DECAY_GRACE_DAYS,
} from "../lib/anomaly";
import { computeExperimentalSignals, trustEngineFromWallet } from "../lib/trust-engine";
import { scoreFromSignals, type RawSignal } from "../lib/score";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

// --- (a) activity spike after long inactivity ---

const spike = detectActivitySpike({ dormantDaysBeforeWindow: 200, recentTxCount: 8 });
check("spike raised after 200d dormancy + 8 txs", spike.raised && spike.subScore === 55, `score=${spike.subScore}`);
check("spike id is stable", spike.id === "activity-spike-after-inactivity");
check("spike reason names the numbers", spike.reason.includes("200 days") && spike.reason.includes("8 txs"));

const bigSpike = detectActivitySpike({ dormantDaysBeforeWindow: 365, recentTxCount: 30 });
check("bigger dormancy + burst scores higher", bigSpike.raised && bigSpike.subScore === 90, `score=${bigSpike.subScore}`);

const shortGap = detectActivitySpike({ dormantDaysBeforeWindow: 100, recentTxCount: 20 });
check("100d gap does not raise", !shortGap.raised && shortGap.subScore === 0 && shortGap.dataKnown);

const fewTx = detectActivitySpike({ dormantDaysBeforeWindow: 300, recentTxCount: 2 });
check("dormant but only 2 txs does not raise", !fewTx.raised && fewTx.dataKnown);

const unknownSpike = detectActivitySpike({ dormantDaysBeforeWindow: null, recentTxCount: 20 });
check("unknown dormancy abstains, never flags", !unknownSpike.raised && !unknownSpike.dataKnown && unknownSpike.subScore === 0);

const unknownRecent = detectActivitySpike({ dormantDaysBeforeWindow: 300, recentTxCount: null });
check("unknown recent count abstains", !unknownRecent.raised && !unknownRecent.dataKnown);

const spikeCapped = detectActivitySpike({ dormantDaysBeforeWindow: 3000, recentTxCount: 500 });
check("spike sub-score caps at 100", spikeCapped.raised && spikeCapped.subScore === 100, `score=${spikeCapped.subScore}`);

// --- (b) abrupt gas-pattern change ---

const gasJump = detectGasPatternChange({
  baseline: { meanGwei: 20, txCount: 10 },
  recent: { meanGwei: 200, txCount: 10 },
});
check("gas 10x jump raises", gasJump.raised, `score=${gasJump.subScore}`);
check("gas 10x jump sub-score is 84", gasJump.subScore === 84, `score=${gasJump.subScore}`);

const gasDrop = detectGasPatternChange({
  baseline: { meanGwei: 90, txCount: 12 },
  recent: { meanGwei: 10, txCount: 12 },
});
check("gas 9x drop raises", gasDrop.raised && gasDrop.subScore > 50, `score=${gasDrop.subScore}`);

const gasStable = detectGasPatternChange({
  baseline: { meanGwei: 20, txCount: 10 },
  recent: { meanGwei: 25, txCount: 10 },
});
check("gas 1.25x move does not raise", !gasStable.raised && gasStable.dataKnown);

const gasUnknown = detectGasPatternChange({
  baseline: { meanGwei: null },
  recent: { meanGwei: null },
});
check("gas unknown means abstain, never flag", !gasUnknown.raised && !gasUnknown.dataKnown && gasUnknown.subScore === 0);

const gasFewSamples = detectGasPatternChange({
  baseline: { meanGwei: 10, txCount: 2 },
  recent: { meanGwei: 100, txCount: 2 },
});
check("gas too few samples abstains", !gasFewSamples.raised && !gasFewSamples.dataKnown);

// --- (c) bridge-only withdrawal usage ---

const bridgeOnly = detectBridgeOnlyUsage({ totalTxCount: 10, bridgeTxCount: 9, knownBridgeContractsMatched: 2 });
check("bridge 9/10 raises", bridgeOnly.raised && bridgeOnly.subScore === 90, `score=${bridgeOnly.subScore}`);

const bridgeMixed = detectBridgeOnlyUsage({ totalTxCount: 10, bridgeTxCount: 4 });
check("bridge 4/10 does not raise", !bridgeMixed.raised && bridgeMixed.dataKnown);

const bridgeFew = detectBridgeOnlyUsage({ totalTxCount: 3, bridgeTxCount: 3 });
check("bridge 3/3 too few txs does not raise", !bridgeFew.raised && bridgeFew.dataKnown);

const bridgeUnknown = detectBridgeOnlyUsage({ totalTxCount: null, bridgeTxCount: null });
check("bridge unknown abstains, never flags", !bridgeUnknown.raised && !bridgeUnknown.dataKnown);

// --- aggregator ---

const report = detectAnomalies({
  activitySpike: { dormantDaysBeforeWindow: 200, recentTxCount: 8 },
  gasPattern: {
    baseline: { meanGwei: 20, txCount: 10 },
    recent: { meanGwei: 25, txCount: 10 },
  },
  bridgeUsage: { totalTxCount: 10, bridgeTxCount: 2 },
});
check("aggregator reports 3 flags", report.flags.length === 3);
check("aggregator anyRaised true when one raises", report.anyRaised);
check("aggregator score is the max raised sub-score", report.anomalyScore === 55, `score=${report.anomalyScore}`);

const emptyReport = detectAnomalies({});
check("aggregator with no inputs reports all unknown", emptyReport.flags.every((f) => !f.dataKnown) && !emptyReport.anyRaised && emptyReport.anomalyScore === 0);

const cleanReport = detectAnomalies({
  activitySpike: { dormantDaysBeforeWindow: 10, recentTxCount: 1 },
});
check("aggregator clean case: no raise, known data", !cleanReport.anyRaised && cleanReport.flags[0].dataKnown);

// Determinism: same inputs, same outputs.
const again = detectAnomalies({
  activitySpike: { dormantDaysBeforeWindow: 200, recentTxCount: 8 },
  bridgeUsage: { totalTxCount: 10, bridgeTxCount: 9 },
});
check(
  "detectors are deterministic",
  JSON.stringify(again) === JSON.stringify(detectAnomalies({
    activitySpike: { dormantDaysBeforeWindow: 200, recentTxCount: 8 },
    bridgeUsage: { totalTxCount: 10, bridgeTxCount: 9 },
  })),
);

// --- score decay (display only) ---

const fresh = applyScoreDecay(80, 10);
check("decay: 10 days, no decay", !fresh.decayed && fresh.decayedScore === 80 && fresh.decayFactor === 1);

const graceEdge = applyScoreDecay(80, SCORE_DECAY_GRACE_DAYS);
check("decay: exactly at grace, no decay", !graceEdge.decayed && graceEdge.decayedScore === 80);

const oneDayPast = applyScoreDecay(80, SCORE_DECAY_GRACE_DAYS + 1);
check("decay: 1 day past grace, factor 0.998", oneDayPast.decayed && oneDayPast.decayFactor === 0.998 && oneDayPast.decayedScore === 79.8, `factor=${oneDayPast.decayFactor} score=${oneDayPast.decayedScore}`);

const stale = applyScoreDecay(80, 130);
check("decay: 130 days, factor 0.8", stale.decayed && stale.decayFactor === 0.8 && stale.decayedScore === 64, `score=${stale.decayedScore}`);

const veryStale = applyScoreDecay(80, 1000);
check("decay: floor caps at 0.5", veryStale.decayed && veryStale.decayFactor === SCORE_DECAY_FLOOR && veryStale.decayedScore === 40, `score=${veryStale.decayedScore}`);

const unknownLast = applyScoreDecay(80, null);
check("decay: unknown last activity, no decay", !unknownLast.decayed && unknownLast.decayedScore === 80 && unknownLast.daysSinceLastActivity === null);

const decayZero = applyScoreDecay(0, 500);
check("decay: zero score stays zero", decayZero.decayedScore === 0);

const decayDeterministic = applyScoreDecay(73.5, 200);
check(
  "decay is deterministic",
  decayDeterministic.decayedScore === applyScoreDecay(73.5, 200).decayedScore &&
    decayDeterministic.decayFactor === applyScoreDecay(73.5, 200).decayFactor,
);
check("decay reason says display only", decayDeterministic.reason.includes("display only"));

// --- revalidation (reuses lib/pass.ts, 90 days) ---

const NOW = Date.parse("2026-12-26T12:00:00-03:00");
const due = revalidationStatus(new Date(NOW - 100 * 24 * 60 * 60 * 1000).toISOString(), NOW);
check("revalidation due after 100 days", due.needsRevalidation && due.revalidationDays === 90);
check("revalidation points at the existing endpoint", due.recheckEndpoint === "/api/pass/recheck");

const freshPass = revalidationStatus(new Date(NOW - 10 * 24 * 60 * 60 * 1000).toISOString(), NOW);
check("revalidation not due after 10 days", !freshPass.needsRevalidation);

const unknownPass = revalidationStatus(null, NOW);
check("revalidation due when last read unknown", unknownPass.needsRevalidation);

// --- shadow wiring: experimental signals on the trust engine ---

const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const raw = structuredClone(empty);
raw.ethereum = { txCount: 60, hasBalance: true };
const h = scoreFromSignals(raw);

const plain = trustEngineFromWallet(h);
const withExp = trustEngineFromWallet(h, {
  experimentalInput: {
    anomaly: { activitySpike: { dormantDaysBeforeWindow: 200, recentTxCount: 8 } },
    daysSinceLastActivity: 130,
    scoreUpdatedAt: new Date(NOW - 100 * 24 * 60 * 60 * 1000).toISOString(),
    nowMs: NOW,
  },
});
check("experimental absent without input", plain.experimental === undefined);
check("experimental present with input", withExp.experimental !== undefined);
check("experimental does not change legacy score", withExp.legacyScore === plain.legacyScore);
check("experimental does not change composite", withExp.composite === plain.composite);
check("experimental does not change V2 decision", withExp.verification.state === plain.verification.state);
check(
  "experimental decayed score is display-only",
  withExp.experimental !== undefined &&
    withExp.experimental.decayedScore.decayedScore === Math.round(plain.legacyScore * 100 * 0.8 * 10) / 10 &&
    withExp.experimental.decayedScore.liveScore === Math.round(plain.legacyScore * 100 * 10) / 10,
  `live=${withExp.experimental?.decayedScore.liveScore} decayed=${withExp.experimental?.decayedScore.decayedScore}`,
);
check(
  "experimental revalidation flag is set",
  withExp.experimental !== undefined && withExp.experimental.revalidation.needsRevalidation === true,
);
check(
  "experimental anomaly flag is raised",
  withExp.experimental !== undefined && withExp.experimental.anomalies.anyRaised === true,
);
check(
  "experimental anySignal true when an anomaly raises",
  withExp.experimental !== undefined && withExp.experimental.anySignal === true,
);
check(
  "experimental cluster flag null without cluster input",
  withExp.experimental !== undefined && withExp.experimental.clusterFlag === null,
);

// Pure helper directly.
const direct = computeExperimentalSignals(80, { daysSinceLastActivity: 130 });
check("computeExperimentalSignals decay matches applyScoreDecay", direct.decayedScore.decayedScore === 64);
check("computeExperimentalSignals no anomaly input means unknown", direct.anomalies.flags.every((f) => !f.dataKnown));

console.log(`\n${passed}/${total} anomaly checks passed`);
