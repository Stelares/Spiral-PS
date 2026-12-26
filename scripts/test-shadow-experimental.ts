/**
 * Phase 6 — shadow experimental wiring tests.
 *
 * Verifies the auto-build in recordTrustShadow (`experimental: true`):
 *  - the auto-built input uses ONLY what is actually known — wallet
 *    age feeds the activity-spike context, `scoreUpdatedAt` feeds
 *    the revalidation flag, and everything else is unknown: the
 *    spike detector abstains (dataKnown=false, never flags), gas /
 *    bridge are omitted (no tx-history/indexer source), there is no
 *    decay (no last-activity source), and the cluster is null (no
 *    batch/funding source);
 *  - the Solana shadow observation is always { live: false,
 *    points: 0 } while the adapter is not live;
 *  - exactly one aggregate console line is logged per experimental
 *    observation, carrying counts/booleans only — never an address,
 *    pass id, Discord id, wallet, exact score, or payload;
 *  - recording never throws with experimental on, even with a null
 *    or failing DB;
 *  - V1 is untouched: score and V2 composite are identical with and
 *    without the experimental opt-in.
 *
 * Run: bun scripts/test-shadow-experimental.ts
 */
import { scoreFromSignals, type RawSignal } from "../lib/score";
import { computeExperimentalSignals, trustEngineFromWallet } from "../lib/trust-engine";
import { recordTrustShadow } from "../lib/trust-shadow";
import { SOLANA_NOT_LIVE_MESSAGE, solanaShadowObservation } from "../lib/adapters/solana";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const withSignals = (patch: Record<string, Partial<RawSignal>>) => {
  const raw = structuredClone(empty);
  for (const [id, p] of Object.entries(patch)) Object.assign(raw[id], p);
  return scoreFromSignals(raw);
};

const live = withSignals({
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});

const NOW_MS = Date.now();
const STALE_READ = new Date(NOW_MS - 100 * 24 * 60 * 60 * 1000); // 100 days ago: past the 90-day revalidation flag
const FRESH_READ = new Date(NOW_MS);

// --- 1. Solana shadow observation: always not-live, 0 points ---
const solana = solanaShadowObservation();
check("solana shadow: adapterId is solana", solana.adapterId === "solana");
check("solana shadow: live is false", solana.live === false);
check("solana shadow: points are 0", solana.points === 0);
check(
  "solana shadow: reason is the shared not-live message",
  solana.reason === SOLANA_NOT_LIVE_MESSAGE,
);

// --- 2. The auto-build input, computed directly: only known inputs ---
const autoBuilt = computeExperimentalSignals(62.5, {
  anomaly: {
    activitySpike: { dormantDaysBeforeWindow: null, recentTxCount: null, walletAgeDays: 400 },
  },
  daysSinceLastActivity: null,
  scoreUpdatedAt: STALE_READ,
});
const spike = autoBuilt.anomalies.flags.find((f) => f.id === "activity-spike-after-inactivity");
check("auto-build: spike abstains (dataKnown false, never flags)", spike !== undefined && spike.dataKnown === false && spike.raised === false);
check(
  "auto-build: gas + bridge abstain (omitted inputs, never flag)",
  autoBuilt.anomalies.flags.every((f) => f.id === "activity-spike-after-inactivity" || (f.dataKnown === false && f.raised === false)),
);
check("auto-build: no anomaly raised, score 0", autoBuilt.anomalies.anyRaised === false && autoBuilt.anomalies.anomalyScore === 0);
check("auto-build: no decay without a last-activity source", autoBuilt.decayedScore.decayed === false && autoBuilt.decayedScore.decayFactor === 1);
check("auto-build: revalidation due from a 100-day-old read", autoBuilt.revalidation.needsRevalidation === true);
check("auto-build: cluster null without a batch source", autoBuilt.clusterFlag === null);
check("auto-build: no signal overall", autoBuilt.anySignal === false);

const freshBuilt = computeExperimentalSignals(62.5, {
  anomaly: {
    activitySpike: { dormantDaysBeforeWindow: null, recentTxCount: null, walletAgeDays: 400 },
  },
  daysSinceLastActivity: null,
  scoreUpdatedAt: FRESH_READ,
});
check("auto-build: fresh read is not due revalidation", freshBuilt.revalidation.needsRevalidation === false);

// --- 3. recordTrustShadow with experimental:true (db null) ---
const v2exp = await recordTrustShadow(null, live, {
  agePromise: Promise.resolve(400),
  experimental: true,
  scoreUpdatedAt: STALE_READ,
});
check("recordTrustShadow experimental returns V2 with experimental signals", v2exp !== null && v2exp.experimental !== undefined);
check(
  "recordTrustShadow experimental: spike abstains",
  v2exp?.experimental?.anomalies.flags[0]?.dataKnown === false &&
    v2exp?.experimental?.anomalies.flags[0]?.raised === false,
);
check(
  "recordTrustShadow experimental: decay factor 1, revalidation due, cluster null, solana not live",
  v2exp?.experimental?.decayedScore.decayFactor === 1 &&
    v2exp?.experimental?.revalidation.needsRevalidation === true &&
    v2exp?.experimental?.clusterFlag === null,
);
check(
  "recordTrustShadow experimental: resolved wallet age flows through (veteran tier)",
  v2exp?.labels.includes("wallet-age-veteran") === true,
);

// --- 4. Exactly one aggregate log line per experimental observation ---
const seen: string[] = [];
const realInfo = console.info;
console.info = (...args: unknown[]) => {
  seen.push(args.map(String).join(" "));
};
const v2logged = await recordTrustShadow(null, live, {
  agePromise: Promise.resolve(400),
  experimental: true,
  scoreUpdatedAt: STALE_READ,
  source: "discord",
});
console.info = realInfo;
const shadowLines = seen.filter((l) => l.startsWith("[trust-shadow] experimental"));
check("experimental logs exactly one aggregate line", shadowLines.length === 1, `lines=${shadowLines.length}`);
const line = shadowLines[0] ?? "";
check(
  "log line matches the aggregate format",
  /^\[trust-shadow\] experimental source=discord anomaliesRaised=false anomalyScore=0 decayed=false decayFactor=1 revalidationDue=true cluster=null solanaLive=false solanaPoints=0$/.test(line),
  line,
);
check(
  "log line carries no address, pass id, wallet, or exact score",
  !/0x[a-fA-F0-9]{40}/.test(line) && !/pass|wallet|score=/.test(line.replace("anomalyScore=", "")),
);
check("logged observation still returns V2", v2logged !== null && v2logged.experimental !== undefined);

// No experimental opt-in → no experimental field and no log line.
const seenOff: string[] = [];
console.info = (...args: unknown[]) => {
  seenOff.push(args.map(String).join(" "));
};
const v2plain = await recordTrustShadow(null, live, { agePromise: Promise.resolve(400) });
console.info = realInfo;
check("no opt-in: no experimental field", v2plain !== null && v2plain.experimental === undefined);
check(
  "no opt-in: no experimental log line",
  seenOff.filter((l) => l.startsWith("[trust-shadow] experimental")).length === 0,
);

// --- 5. Recording never throws with experimental on ---
const failingDb = {
  query: async () => {
    throw new Error("simulated DB outage");
  },
} as never;
const survived = await recordTrustShadow(failingDb, live, {
  agePromise: Promise.resolve(400),
  experimental: true,
  scoreUpdatedAt: STALE_READ,
});
check("failing DB with experimental on still returns V2 (never throws)", survived !== null && survived.experimental !== undefined);
const nullDb = await recordTrustShadow(null, live, { experimental: true, scoreUpdatedAt: null });
check(
  "null DB + null scoreUpdatedAt: experimental computed, revalidation due (fail closed on the nudge)",
  nullDb !== null &&
    nullDb.experimental !== undefined &&
    nullDb.experimental.revalidation.needsRevalidation === true,
);

// --- 6. V1 untouched: score and composite identical with/without experimental ---
const v2off = await recordTrustShadow(null, live, { agePromise: Promise.resolve(400) });
check(
  "V1 identical: composite with and without experimental",
  v2exp !== null && v2off !== null && v2exp.composite === v2off.composite,
  `exp=${v2exp?.composite} off=${v2off?.composite}`,
);
check(
  "V1 identical: legacy score with and without experimental",
  v2exp !== null && v2off !== null && v2exp.legacyScore === v2off.legacyScore,
);
const pureOff = trustEngineFromWallet(live, { walletAgeDays: 400 });
const pureOn = trustEngineFromWallet(live, {
  walletAgeDays: 400,
  experimentalInput: {
    anomaly: {
      activitySpike: { dormantDaysBeforeWindow: null, recentTxCount: null, walletAgeDays: 400 },
    },
    daysSinceLastActivity: null,
    scoreUpdatedAt: STALE_READ,
  },
});
check(
  "V1 identical (pure engine): composite/dimensions unchanged by experimental input",
  pureOn.composite === pureOff.composite &&
    pureOn.reputation.score === pureOff.reputation.score &&
    pureOn.trust.score === pureOff.trust.score &&
    pureOn.sybilResistance.score === pureOff.sybilResistance.score,
);
check(
  "V1 identical (pure engine): legacy score unchanged by experimental input",
  pureOn.legacyScore === pureOff.legacyScore && pureOn.legacyScore === live.score,
);

console.log(`\n${passed}/${total} passed — shadow experimental wiring`);
if (passed !== total) process.exitCode = 1;
