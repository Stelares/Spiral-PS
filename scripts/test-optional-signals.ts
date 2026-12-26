/**
 * Phase 5 optional light-signal tests (pure, no network, no DB,
 * no provider API calls).
 * Verifies: per-signal caps, total cap (<= 10), opt-in gating (no
 * consent = 0 points and no record), age bands, handle hashing
 * (never the raw handle), and the never-alone-for-seal invariant
 * (light signals alone can never reach 50 and can never grant a seal).
 * Run: bun scripts/test-optional-signals.ts
 */
import {
  combineWithLightSignals,
  computeOptionalSignals,
  hashOptionalSignalHandle,
  LIGHT_SIGNALS_TOTAL_CAP,
  lightSignalsAloneBelowSeal,
  lightSignalsCanGrantSeal,
  OPTIONAL_SIGNAL_CAPS,
  optionalSignalPoints,
  signalAgeBand,
  VERIFIED_HUMAN_MIN_POINTS,
  type OptionalSignalLink,
} from "../lib/optional-signals";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

// --- (1) caps ---
check("github caps at 3", OPTIONAL_SIGNAL_CAPS.github === 3);
check("ens caps at 2", OPTIONAL_SIGNAL_CAPS.ens === 2);
check("lens caps at 2", OPTIONAL_SIGNAL_CAPS.lens === 2);
check("farcaster caps at 3", OPTIONAL_SIGNAL_CAPS.farcaster === 3);
check("total light-signal cap is 10", LIGHT_SIGNALS_TOTAL_CAP === 10);
check("total cap is below the Verified Human bar", LIGHT_SIGNALS_TOTAL_CAP < VERIFIED_HUMAN_MIN_POINTS);
check("Verified Human bar is 50 points (V1, unchanged)", VERIFIED_HUMAN_MIN_POINTS === 50);

// --- (2) age bands ---
check(
  "age bands: new < 90, established 90-364, long-standing >= 365",
  signalAgeBand(0) === "new" &&
    signalAgeBand(89) === "new" &&
    signalAgeBand(90) === "established" &&
    signalAgeBand(364) === "established" &&
    signalAgeBand(365) === "long-standing" &&
    signalAgeBand(3000) === "long-standing",
);
check("unknown age is null, never invented", signalAgeBand(null) === null && signalAgeBand(undefined) === null);

// --- (3) points per provider per band never exceed the cap ---
for (const provider of ["github", "ens", "lens", "farcaster"] as const) {
  for (const band of ["new", "established", "long-standing", null] as const) {
    const points = optionalSignalPoints(provider, band);
    check(
      `${provider}/${band ?? "unknown"} points within cap`,
      points >= 0 && points <= OPTIONAL_SIGNAL_CAPS[provider],
    );
  }
}
check(
  "long-standing earns the full cap",
  optionalSignalPoints("github", "long-standing") === 3 &&
    optionalSignalPoints("farcaster", "long-standing") === 3 &&
    optionalSignalPoints("ens", "long-standing") === 2 &&
    optionalSignalPoints("lens", "long-standing") === 2,
);

// --- (4) opt-in gating: no consent = 0 points, no record ---
const noConsent: OptionalSignalLink[] = [
  { provider: "github", consented: false, handle: "someone", ageDays: 900 },
  { provider: "ens", consented: false, handle: "someone.eth", ageDays: 900 },
  { provider: "lens", consented: false, handle: "someone.lens", ageDays: 900 },
  { provider: "farcaster", consented: false, handle: "someone", ageDays: 900 },
];
const gated = computeOptionalSignals(noConsent);
check("no consent: zero signals recorded", gated.signals.length === 0);
check("no consent: zero points", gated.totalPoints === 0);

// --- (5) consented links record presence + hash + band, never raw handles ---
const links: OptionalSignalLink[] = [
  { provider: "github", consented: true, handle: "DevExample", ageDays: 900 },
  { provider: "ens", consented: true, handle: "dev.eth", ageDays: 200 },
  { provider: "lens", consented: true, handle: "dev.lens", ageDays: 30 },
  { provider: "farcaster", consented: true, handle: "dev", ageDays: null },
];
const result = computeOptionalSignals(links);
check("consented links all recorded", result.signals.length === 4);
check(
  "total is the sum of signal points",
  result.totalPoints === 3 + 2 + 1 + 1,
  `got ${result.totalPoints}`,
);
const github = result.signals.find((s) => s.provider === "github");
check("github record keeps the age band", github?.ageBand === "long-standing");
check("github record keeps a handle hash, not the handle", Boolean(github?.handleHash) && !JSON.stringify(github).includes("DevExample"));
check(
  "handle hash is case-insensitive and deterministic",
  hashOptionalSignalHandle("github", "DevExample") === hashOptionalSignalHandle("github", "devexample"),
);
check(
  "handle hash differs per provider (unlinkable)",
  hashOptionalSignalHandle("github", "dev") !== hashOptionalSignalHandle("farcaster", "dev"),
);
const noHandle = computeOptionalSignals([{ provider: "github", consented: true }]);
check("a link without a handle still records presence", noHandle.signals.length === 1 && noHandle.signals[0].handleHash === null);

// --- (6) total cap holds even with duplicate links ---
const maxed: OptionalSignalLink[] = [
  { provider: "github", consented: true, ageDays: 900 },
  { provider: "github", consented: true, ageDays: 900 },
  { provider: "ens", consented: true, ageDays: 900 },
  { provider: "lens", consented: true, ageDays: 900 },
  { provider: "farcaster", consented: true, ageDays: 900 },
  { provider: "farcaster", consented: true, ageDays: 900 },
];
check(
  "total never exceeds the cap, even with duplicate links",
  computeOptionalSignals(maxed).totalPoints <= LIGHT_SIGNALS_TOTAL_CAP,
  `got ${computeOptionalSignals(maxed).totalPoints}`,
);

// --- (7) never alone for the seal ---
const allMax: OptionalSignalLink[] = [
  { provider: "github", consented: true, ageDays: 900 },
  { provider: "ens", consented: true, ageDays: 900 },
  { provider: "lens", consented: true, ageDays: 900 },
  { provider: "farcaster", consented: true, ageDays: 900 },
];
const maxLight = computeOptionalSignals(allMax).totalPoints;
check("every provider linked at max age totals exactly 10", maxLight === 10, `got ${maxLight}`);
check("light signals alone stay below the seal bar", lightSignalsAloneBelowSeal(maxLight) === true);
check("light signals alone score 10 of 50", combineWithLightSignals(0, maxLight) === 10);
check("lightSignalsCanGrantSeal is false by construction", lightSignalsCanGrantSeal(maxLight) === false);
check(
  "light signals can top up a chain score but never substitute for it",
  combineWithLightSignals(45, maxLight) === 55 && combineWithLightSignals(95, maxLight) === 100,
);

console.log(`\noptional-signals: ${passed}/${total} checks passed`);
if (passed !== total) process.exitCode = 1;
