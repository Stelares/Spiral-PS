/**
 * Anti-Sybil config loader tests. No network, no DB.
 * Run: bun scripts/test-sybil-config.ts
 */
import {
  clusterScoreAdjustment,
  loadSybilConfig,
  resetSybilConfigWarningForTests,
  SYBIL_CONFIG_DEFAULTS,
  SYBIL_CONFIG_ENV,
} from "../lib/sybil-config";
import { detectFundingClusters } from "../lib/sybil-cluster";
import { applyScoreDecay, detectActivitySpike } from "../lib/anomaly";
import { trustEngineFromWallet, walletAgeTier } from "../lib/trust-engine";
import { scoreFromSignals, type RawSignal } from "../lib/score";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const defaults = loadSybilConfig({});
check("empty env uses fallbacks", defaults.usingDefaults === true);
check(
  "fallback cluster flag min matches shipped default",
  defaults.clusterFlagMin === SYBIL_CONFIG_DEFAULTS.clusterFlagMin,
);
check(
  "fallback medium/high bands match shipped defaults",
  defaults.clusterMediumMin === SYBIL_CONFIG_DEFAULTS.clusterMediumMin &&
    defaults.clusterHighMin === SYBIL_CONFIG_DEFAULTS.clusterHighMin,
);
check(
  "fallback adjustments match shipped defaults",
  defaults.clusterAdjustMedium === SYBIL_CONFIG_DEFAULTS.clusterAdjustMedium &&
    defaults.clusterAdjustHigh === SYBIL_CONFIG_DEFAULTS.clusterAdjustHigh,
);
check("cluster adjustment is 0 below the medium band", clusterScoreAdjustment(defaults.clusterFlagMin, defaults) === 0);
check(
  "cluster adjustment uses the medium band",
  clusterScoreAdjustment(defaults.clusterMediumMin, defaults) === defaults.clusterAdjustMedium,
);
check(
  "cluster adjustment uses the high band",
  clusterScoreAdjustment(defaults.clusterHighMin, defaults) === defaults.clusterAdjustHigh,
);

const overrideEnv = {
  [SYBIL_CONFIG_ENV.clusterFlagMin]: "4",
  [SYBIL_CONFIG_ENV.clusterMediumMin]: "6",
  [SYBIL_CONFIG_ENV.clusterHighMin]: "12",
  [SYBIL_CONFIG_ENV.clusterAdjustMedium]: "3",
  [SYBIL_CONFIG_ENV.clusterAdjustHigh]: "7",
  [SYBIL_CONFIG_ENV.spikeMinDormantDays]: "90",
  [SYBIL_CONFIG_ENV.decayGraceDays]: "10",
  [SYBIL_CONFIG_ENV.ageEstablishedDays]: "20",
  [SYBIL_CONFIG_ENV.noNativeBalancePenalty]: "6",
};
const overridden = loadSybilConfig(overrideEnv);
check("override is not marked as all-defaults", overridden.usingDefaults === false);
check("override cluster flag min", overridden.clusterFlagMin === 4);
check("override medium adjustment", clusterScoreAdjustment(6, overridden) === 3);
check("override high adjustment", clusterScoreAdjustment(12, overridden) === 7);

const funder = "0x1111111111111111111111111111111111111111";
const wallet = (n: number) => `0x${String(n).padStart(40, "a")}`;
const prev: Record<string, string | undefined> = {};
function setEnv(pairs: Record<string, string>) {
  for (const [key, value] of Object.entries(pairs)) {
    prev[key] = process.env[key];
    process.env[key] = value;
  }
}
function restoreEnv() {
  for (const [key, value] of Object.entries(prev)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

try {
  setEnv({
    SPIRALID_SYBIL_CLUSTER_FLAG_MIN: "4",
    SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN: "6",
    SPIRALID_SYBIL_CLUSTER_HIGH_MIN: "12",
  });
  const size3 = detectFundingClusters([
    { walletId: wallet(1), firstFunder: funder },
    { walletId: wallet(2), firstFunder: funder },
    { walletId: wallet(3), firstFunder: funder },
  ]);
  check("override: size 3 is below the raised flag min", size3.clusters.length === 0);

  const size4 = detectFundingClusters([
    { walletId: wallet(1), firstFunder: funder },
    { walletId: wallet(2), firstFunder: funder },
    { walletId: wallet(3), firstFunder: funder },
    { walletId: wallet(4), firstFunder: funder },
  ]);
  check("override: size 4 flags as low risk", size4.clusters[0]?.size === 4 && size4.clusters[0]?.risk === "low");

  const size6 = detectFundingClusters(
    Array.from({ length: 6 }, (_, i) => ({ walletId: wallet(10 + i), firstFunder: funder })),
  );
  check("override: size 6 is medium risk", size6.clusters[0]?.risk === "medium");

  process.env.SPIRALID_SYBIL_SPIKE_MIN_DORMANT_DAYS = "90";
  const spike = detectActivitySpike({ dormantDaysBeforeWindow: 100, recentTxCount: 5 });
  check("override: spike fires at the lowered dormant floor", spike.raised === true);

  process.env.SPIRALID_SYBIL_DECAY_GRACE_DAYS = "10";
  const decay = applyScoreDecay(80, 11);
  check("override: decay starts after the lowered grace", decay.decayed === true);

  process.env.SPIRALID_SYBIL_AGE_ESTABLISHED_DAYS = "20";
  check("override: age 20 is established", walletAgeTier(20).tier === "established");
} finally {
  restoreEnv();
  delete process.env.SPIRALID_SYBIL_SPIKE_MIN_DORMANT_DAYS;
  delete process.env.SPIRALID_SYBIL_DECAY_GRACE_DAYS;
  delete process.env.SPIRALID_SYBIL_AGE_ESTABLISHED_DAYS;
}

let threw = false;
try {
  loadSybilConfig({ SPIRALID_SYBIL_CLUSTER_FLAG_MIN: "nope" });
} catch {
  threw = true;
}
check("invalid integer fails closed", threw);

threw = false;
try {
  loadSybilConfig({
    SPIRALID_SYBIL_CLUSTER_FLAG_MIN: "8",
    SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN: "5",
    SPIRALID_SYBIL_CLUSTER_HIGH_MIN: "10",
  });
} catch {
  threw = true;
}
check("unordered cluster bands fail closed", threw);

threw = false;
try {
  loadSybilConfig({
    SPIRALID_SYBIL_WEIGHT_REPUTATION: "0.5",
    SPIRALID_SYBIL_WEIGHT_TRUST: "0.5",
    SPIRALID_SYBIL_WEIGHT_SYBIL: "0.5",
  });
} catch {
  threw = true;
}
check("weights that do not sum to 1 fail closed", threw);

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
};
try {
  resetSybilConfigWarningForTests();
  loadSybilConfig({ NODE_ENV: "production" });
  check(
    "production warns when fallbacks are in use",
    warnings.some((line) => line.includes("[sybil-config]") && line.includes("fallback")),
  );
} finally {
  console.warn = originalWarn;
  resetSybilConfigWarningForTests();
}

const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const raw = structuredClone(empty);
raw.ethereum = { txCount: 40, hasBalance: true };
const baseline = trustEngineFromWallet(scoreFromSignals(raw));
check("default engine path still returns a sybil score", Number.isFinite(baseline.sybilResistance.score));

console.log(`\n${passed}/${total} sybil-config checks passed`);
