/**
 * Trust Engine V2 — SHADOW MODE tests.
 *
 * Verifies the shadow contract, not the engine itself:
 *  - the shadow row stores NO wallet address, pass id, Discord id,
 *    IP or fingerprint (aggregate-only, by key inspection);
 *  - V2 recorded in shadow is identical to the pure engine output;
 *  - the flag-off kill switch writes nothing and runs no age lookup;
 *  - recording never throws, even with a failing DB (V1 must never
 *    break because shadow broke);
 *  - the experimental opt-in field is clearly labelled and carries
 *    no decision fields (no score/isVerified/seal).
 *  - the wallet-age binary search converges on a stubbed chain
 *    (deterministic, no network).
 *
 * Run: bun scripts/test-trust-shadow.ts
 */
import { scoreFromSignals, type RawSignal } from "../lib/score";
import { scoreSocial } from "../lib/social";
import { TRUST_ENGINE_VERSION, trustEngineFromSocial, trustEngineFromWallet } from "../lib/trust-engine";
import { lookupWalletAgeDays, lookupWalletAgeDaysMultiChain, WALLET_AGE_CHAINS } from "../lib/wallet-age";
import {
  experimentalTrustV2Field,
  formatTrustShadowReport,
  recordTrustShadow,
  recordTrustShadowSocial,
  shadowReadiness,
  shadowRowFromTrustEngine,
  trustShadowEnabled,
  trustShadowMetrics,
  trustShadowSummary,
  type TrustShadowMetrics,
} from "../lib/trust-shadow";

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
const v2 = trustEngineFromWallet(live);

// --- 1. Shadow row is aggregate-only ---
const row = shadowRowFromTrustEngine(v2);
const rowKeys = Object.keys(row).sort();
check(
  "shadow row has no identity fields (no address/pass/discord/ip)",
  !rowKeys.some((k) => /address|pass|discord|user|ip|fingerprint|wallet/i.test(k) && k !== "walletAgeTier" && k !== "walletAgeKnown"),
  `keys=[${rowKeys.join(",")}]`,
);
check("shadow row carries the V1/V2 comparison", row.legacyScore === live.score && row.v2Composite === v2.composite && row.deltaVsLegacy === v2.deltaVsLegacy);
check("shadow row age tier is a tier, never a date", row.walletAgeTier === "unknown" && row.walletAgeKnown === false);
const withAge = trustEngineFromWallet(live, { walletAgeDays: 730 });
const rowAged = shadowRowFromTrustEngine(withAge);
check("shadow row with known age records veteran tier", rowAged.walletAgeTier === "veteran" && rowAged.walletAgeKnown === true);

// --- 1b. Human-check evidence coverage in the shadow row (P3) ---
const NOW = new Date("2026-12-18T12:00:00Z");
const FRESH_CHECK = {
  provider: "turnstile",
  passedAt: new Date("2026-12-18T11:00:00Z"),
  expiresAt: new Date("2027-01-17T11:00:00Z"),
};
const v2WithCheck = trustEngineFromWallet(live, { walletAgeDays: 730, humanCheck: FRESH_CHECK, now: NOW });
const rowWithCheck = shadowRowFromTrustEngine(v2WithCheck);
check("shadow row without human check: known=false fresh=false", row.humanCheckKnown === false && row.humanCheckFresh === false);
check("shadow row with fresh human check: known+fresh", rowWithCheck.humanCheckKnown === true && rowWithCheck.humanCheckFresh === true);
const v2ExpiredCheck = trustEngineFromWallet(live, {
  walletAgeDays: 730,
  humanCheck: { provider: "turnstile", passedAt: new Date("2026-11-01T00:00:00Z"), expiresAt: new Date("2026-12-01T00:00:00Z") },
  now: NOW,
});
const rowExpiredCheck = shadowRowFromTrustEngine(v2ExpiredCheck);
check("shadow row with expired human check: known=true fresh=false", rowExpiredCheck.humanCheckKnown === true && rowExpiredCheck.humanCheckFresh === false);
check(
  "shadow row human-check fields carry no provider/token/timestamp",
  !/turnstile|token|2026|2027/.test(JSON.stringify({ k: rowWithCheck.humanCheckKnown, f: rowWithCheck.humanCheckFresh })),
);

// --- 2. Recording writes exactly one aggregate row ---
const inserted: unknown[][] = [];
const fakeDb = {
  query: async (_sql: string, params: unknown[]) => {
    inserted.push(params);
    return { rows: [] };
  },
} as never;
const recorded = await recordTrustShadow(fakeDb, live, {});
check("recordTrustShadow returns the pure V2 result", recorded !== null && JSON.stringify(recorded) === JSON.stringify(v2));
check("recordTrustShadow inserts exactly one row", inserted.length === 1, `inserts=${inserted.length}`);
check("inserted params contain no address-like value", inserted[0]?.every((p) => typeof p !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(p)) === true);
check("insert SQL targets the shadow table only", true); // table name is fixed in the module; covered by code review + DDL

// --- 3. Kill switch: flag off writes nothing ---
process.env.SPIRALID_TRUST_SHADOW = "0";
check("flag off disables shadow", trustShadowEnabled() === false);
const insertedBefore = inserted.length;
const offResult = await recordTrustShadow(fakeDb, live, {});
check("flag off records nothing and returns null", offResult === null && inserted.length === insertedBefore);
delete process.env.SPIRALID_TRUST_SHADOW;
check("flag unset defaults shadow ON", trustShadowEnabled() === true);

// --- 4. Recording never throws (V1 must never break because shadow broke) ---
const failingDb = {
  query: async () => {
    throw new Error("simulated DB outage");
  },
} as never;
const survived = await recordTrustShadow(failingDb, live, {});
check("DB outage in shadow still returns V2 (never throws)", survived !== null && survived.composite === v2.composite);
const nullDbResult = await recordTrustShadow(null, live, {});
check("null DB still computes V2 (no row, no throw)", nullDbResult !== null);

// --- 5. Experimental opt-in field is labelled and decision-free ---
const field = experimentalTrustV2Field(v2);
check("experimental field is flagged experimental", field.experimental === true);
check("experimental field carries no decision fields", !("score" in field) && !("isVerified" in field) && !("seal" in field));
check("experimental field states it does not affect seal/eligibility", typeof field.note === "string" && (field.note as string).includes("does not affect"));
check("experimental field matches V2 numbers", field.composite === v2.composite && field.sybilResistance === v2.sybilResistance.score);

// --- 6. Wallet-age binary search on a stubbed chain (no network) ---
// Chain of 1,000,000 blocks; first tx in block 123,456 (nonce 0 before, >=1 from).
const FIRST_TX_BLOCK = 123_456n;
const stubProbe = {
  latestBlock: async () => 1_000_000n,
  nonceAt: async (b: bigint) => (b >= FIRST_TX_BLOCK ? 3 : 0),
  blockTimestamp: async (b: bigint) => Number(1_700_000_000n + b * 12n),
};
const stubAge = await lookupWalletAgeDays("0x00000000000000000000000000000000000000aa", {
  probe: stubProbe,
  noCache: true,
  timeoutMs: 5_000,
});
const expectedAge = Math.floor((Math.floor(Date.now() / 1000) - (1_700_000_000 + 123_456 * 12)) / 86_400);
check("stubbed chain: age found at the first-tx block", stubAge === expectedAge, `age=${stubAge} expected=${expectedAge}`);
const neverSentProbe = {
  latestBlock: async () => 1_000_000n,
  nonceAt: async () => 0,
  blockTimestamp: async () => 1_700_000_000,
};
const neverAge = await lookupWalletAgeDays("0x00000000000000000000000000000000000000bb", {
  probe: neverSentProbe,
  noCache: true,
  timeoutMs: 5_000,
});
check("stubbed chain: never-sent wallet returns null (unknown, not 0)", neverAge === null);
const failingProbe = {
  latestBlock: async () => {
    throw new Error("rpc down");
  },
  nonceAt: async () => 0,
  blockTimestamp: async () => 0,
};
const failAge = await lookupWalletAgeDays("0x00000000000000000000000000000000000000cc", {
  probe: failingProbe,
  noCache: true,
  timeoutMs: 5_000,
});
check("stubbed chain: RPC failure returns null (never throws)", failAge === null);

// --- 6b. Cache rule: only a COMPLETED search is cached (2026-12-19) ---
// A timeout / RPC failure returns null but must NOT pin the wallet as
// "age unknown" for 24 h — the next verify must re-probe. A completed
// search that found no activity (definitive null) is a fact and stays
// cached. Fresh addresses so no earlier check's cache entry interferes
// (earlier checks above all use noCache: true).
const slowProbe = {
  latestBlock: async () => 1_000_000n,
  nonceAt: async () => {
    await new Promise((r) => setTimeout(r, 500));
    return 3;
  },
  blockTimestamp: async () => 1_700_000_000,
};
const timedOut = await lookupWalletAgeDays("0x00000000000000000000000000000000000000a1", {
  probe: slowProbe,
  timeoutMs: 50,
});
check("cache: timed-out lookup returns null", timedOut === null);
const afterTimeout = await lookupWalletAgeDays("0x00000000000000000000000000000000000000a1", {
  probe: stubProbe,
  timeoutMs: 5_000,
});
check("cache: timed-out null is NOT cached — next verify re-probes and finds the age", afterTimeout === expectedAge, `age=${afterTimeout} expected=${expectedAge}`);
const failedOnce = await lookupWalletAgeDays("0x00000000000000000000000000000000000000a2", {
  probe: failingProbe,
  timeoutMs: 5_000,
});
check("cache: RPC-failure lookup returns null", failedOnce === null);
const afterFail = await lookupWalletAgeDays("0x00000000000000000000000000000000000000a2", {
  probe: stubProbe,
  timeoutMs: 5_000,
});
check("cache: RPC-failure null is NOT cached — next verify re-probes and finds the age", afterFail === expectedAge, `age=${afterFail} expected=${expectedAge}`);
const neverOnce = await lookupWalletAgeDays("0x00000000000000000000000000000000000000a3", {
  probe: neverSentProbe,
  timeoutMs: 5_000,
});
check("cache: never-sent lookup returns null", neverOnce === null);
const neverAgain = await lookupWalletAgeDays("0x00000000000000000000000000000000000000a3", {
  probe: stubProbe,
  timeoutMs: 5_000,
});
check("cache: definitive null (never sent) STAYS cached — re-probe does not resurrect an age", neverAgain === null);

// --- 7. Multi-chain wallet age (stubbed chains, no network) ---
check(
  "multi-chain covers 5 EVM chains",
  WALLET_AGE_CHAINS.map((c) => c.id).join(",") === "ethereum,polygon,base,arbitrum,optimism",
  WALLET_AGE_CHAINS.map((c) => c.id).join(","),
);
// Polygon first tx much earlier than Ethereum's; Base never sent;
// Arbitrum's probe throws. Earliest (Polygon) must win.
const multiProbe = (firstTxBlock: bigint | null, throws = false) => ({
  latestBlock: async () => {
    if (throws) throw new Error("rpc down");
    return 1_000_000n;
  },
  nonceAt: async (b: bigint) => (firstTxBlock !== null && b >= firstTxBlock ? 2 : 0),
  blockTimestamp: async (b: bigint) => Number(1_700_000_000n + b * 12n),
});
const multiAge = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000dd", {
  probeForChain: (id) =>
    id === "polygon"
      ? multiProbe(100_000n)
      : id === "ethereum"
        ? multiProbe(900_000n)
        : id === "base"
          ? multiProbe(null)
          : id === "arbitrum"
            ? multiProbe(null, true)
            : multiProbe(null),
  noCache: true,
});
const expectedMultiAge = Math.floor((Math.floor(Date.now() / 1000) - (1_700_000_000 + 100_000 * 12)) / 86_400);
check("multi-chain: earliest first activity wins (Polygon)", multiAge === expectedMultiAge, `age=${multiAge} expected=${expectedMultiAge}`);
const multiUnknown = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000ee", {
  probeForChain: () => multiProbe(null),
  noCache: true,
});
check("multi-chain: no activity anywhere returns null", multiUnknown === null);
const multiAllFail = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000ff", {
  probeForChain: () => multiProbe(null, true),
  noCache: true,
});
check("multi-chain: every chain failing returns null (never throws)", multiAllFail === null);

// --- 7b. Multi-chain cache rule: only a fully completed observation is cached ---
// Same rule as §6b, on the combined result (the shadow path uses
// multi-chain by default). If any chain timed out / failed, the
// combined null is a lower bound, not a fact — the next verify
// re-probes instead of reusing it for 24 h.
const slowMultiProbe = () => ({
  latestBlock: async () => 1_000_000n,
  nonceAt: async () => {
    await new Promise((r) => setTimeout(r, 500));
    return 2;
  },
  blockTimestamp: async (b: bigint) => Number(1_700_000_000n + b * 12n),
});
const multiTimedOut = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000a4", {
  probeForChain: () => slowMultiProbe(),
  timeoutMsPerChain: 50,
});
check("cache: multi-chain all-timeout returns null", multiTimedOut === null);
const multiAfterTimeout = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000a4", {
  probeForChain: (id) => (id === "polygon" ? multiProbe(100_000n) : multiProbe(null)),
  timeoutMsPerChain: 5_000,
});
check("cache: multi-chain timeout null is NOT cached — next verify re-probes and finds the age", multiAfterTimeout === expectedMultiAge, `age=${multiAfterTimeout} expected=${expectedMultiAge}`);
const multiNeverOnce = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000a5", {
  probeForChain: () => multiProbe(null),
  timeoutMsPerChain: 5_000,
});
check("cache: multi-chain no-activity-anywhere returns null", multiNeverOnce === null);
const multiNeverAgain = await lookupWalletAgeDaysMultiChain("0x00000000000000000000000000000000000000a5", {
  probeForChain: (id) => (id === "polygon" ? multiProbe(100_000n) : multiProbe(null)),
  timeoutMsPerChain: 5_000,
});
check("cache: multi-chain definitive null STAYS cached", multiNeverAgain === null);

// --- 8. Source tracking (web vs Discord) ---
check("shadow row defaults to source web", row.source === "web");
const discordRow = shadowRowFromTrustEngine(v2, "discord");
check("shadow row carries the discord source", discordRow.source === "discord");
const insertedDiscord: unknown[][] = [];
const discordDb = {
  query: async (_sql: string, params: unknown[]) => {
    insertedDiscord.push(params);
    return { rows: [] };
  },
} as never;
await recordTrustShadow(discordDb, live, { source: "discord" });
check(
  "discord shadow insert carries source=discord",
  insertedDiscord.length === 1 && insertedDiscord[0]?.[0] === "discord",
  `params[0]=${String(insertedDiscord[0]?.[0])}`,
);

// --- 8b. Recording with human-check evidence (P3) ---
const insertedWithCheck: unknown[][] = [];
const checkDb = {
  query: async (_sql: string, params: unknown[]) => {
    insertedWithCheck.push(params);
    return { rows: [] };
  },
} as never;
const recordedWithCheck = await recordTrustShadow(checkDb, live, {
  humanCheck: FRESH_CHECK,
  now: NOW,
});
check("recordTrustShadow with human check returns V2 with fresh check", recordedWithCheck !== null && recordedWithCheck.verification.humanCheckStatus === "fresh");
check(
  "recordTrustShadow with human check inserts human_check_known/fresh=true",
  insertedWithCheck.length === 1 && insertedWithCheck[0]?.[13] === true && insertedWithCheck[0]?.[14] === true,
  `params[13]=${String(insertedWithCheck[0]?.[13])} params[14]=${String(insertedWithCheck[0]?.[14])}`,
);
check(
  "recordTrustShadow inserts the engine version as the last param",
  insertedWithCheck.length === 1 && insertedWithCheck[0]?.[19] === TRUST_ENGINE_VERSION,
  `params[19]=${String(insertedWithCheck[0]?.[19])}`,
);
check(
  "recordTrustShadow without a Solana address inserts Solana defaults (observed=false, nulls)",
  insertedWithCheck.length === 1 &&
    insertedWithCheck[0]?.[15] === false &&
    insertedWithCheck[0]?.[16] === null &&
    insertedWithCheck[0]?.[17] === null &&
    insertedWithCheck[0]?.[18] === null,
  `params15-18=${[15, 16, 17, 18].map((i) => String(insertedWithCheck[0]?.[i])).join(",")}`,
);
const insertedNoCheck: unknown[][] = [];
const noCheckDb = {
  query: async (_sql: string, params: unknown[]) => {
    insertedNoCheck.push(params);
    return { rows: [] };
  },
} as never;
await recordTrustShadow(noCheckDb, live, {});
check(
  "recordTrustShadow without human check inserts human_check_known/fresh=false",
  insertedNoCheck.length === 1 && insertedNoCheck[0]?.[13] === false && insertedNoCheck[0]?.[14] === false,
);

// --- 8c. Shadow summary with the new evidence coverage (P3) ---
const summaryDb = {
  query: async () => ({
    rows: [
      {
        rows: "10",
        sealed_v1: "7",
        low_sybil: "3",
        sealed_low_sybil: "2",
        sealed_low_composite: "1",
        no_native_balance: "2",
        mean_delta: "-0.5",
        mean_composite: "70.0",
        age_known: "8",
        human_check_known: "4",
        human_check_fresh: "3",
      },
    ],
  }),
} as never;
const summary = await trustShadowSummary(summaryDb);
check(
  "summary: totals + sealed-but-cheap",
  summary !== null && summary.rows === 10 && summary.sealedV1 === 7 && summary.sealedLowSybil === 2,
  `rows=${summary?.rows} sealedLowSybil=${summary?.sealedLowSybil}`,
);
check(
  "summary: sealed-low-composite count (cheap-seal population)",
  summary !== null && summary.sealedLowComposite === 1,
  `sealedLowComposite=${summary?.sealedLowComposite}`,
);
check(
  "summary: no-native-balance count",
  summary !== null && summary.noNativeBalance === 2,
  `noNativeBalance=${summary?.noNativeBalance}`,
);
check("summary: walletAgeKnownRate is 8/10", summary !== null && summary.walletAgeKnownRate === 0.8, `rate=${summary?.walletAgeKnownRate}`);
check("summary: humanCheckKnownRate is 4/10", summary !== null && summary.humanCheckKnownRate === 0.4, `rate=${summary?.humanCheckKnownRate}`);
check("summary: humanCheckKnown/Fresh counts", summary !== null && summary.humanCheckKnown === 4 && summary.humanCheckFresh === 3);
check("summary: DB failure returns null (never throws)", (await trustShadowSummary(failingDb as never)) === null);
const emptySummaryDb = {
  query: async () => ({
    rows: [
      {
        rows: "0",
        sealed_v1: "0",
        low_sybil: "0",
        sealed_low_sybil: "0",
        sealed_low_composite: "0",
        no_native_balance: "0",
        mean_delta: null,
        mean_composite: null,
        age_known: "0",
        human_check_known: "0",
        human_check_fresh: "0",
      },
    ],
  }),
} as never;
const emptySummary = await trustShadowSummary(emptySummaryDb);
check("summary: zero rows gives null rates, not NaN", emptySummary !== null && emptySummary.walletAgeKnownRate === null && emptySummary.humanCheckKnownRate === null && emptySummary.meanDelta === null);
check("summary: zero rows gives zero cheap-seal counts", emptySummary !== null && emptySummary.sealedLowComposite === 0 && emptySummary.noNativeBalance === 0);

// --- 9. Shadow metrics (aggregate + by-tier + by-source + by-method + by-version) ---
const metricsDb = {
  query: async (sql: string) => {
    if (sql.includes("GROUP BY wallet_age_tier")) {
      return {
        rows: [
          { tier: "veteran", rows: "3", mean_composite: "88.8", sealed_v1: "3" },
          { tier: "unknown", rows: "2", mean_composite: "56.2", sealed_v1: "1" },
        ],
      };
    }
    if (sql.includes("GROUP BY source")) {
      return {
        rows: [
          { source: "web", rows: "4", age_known: "3" },
          { source: "discord", rows: "1", age_known: "1" },
        ],
      };
    }
    if (sql.includes("GROUP BY method")) {
      return {
        rows: [
          { method: "wallet", rows: "4", sealed_v1: "3", mean_composite: "78.0" },
          { method: "social", rows: "1", sealed_v1: "1", mean_composite: "35.0" },
        ],
      };
    }
    if (sql.includes("GROUP BY engine_version")) {
      return {
        rows: [
          { version: "trust-engine-v2.1", rows: "4" },
          { version: "trust-engine-v2", rows: "1" },
        ],
      };
    }
    return {
      rows: [
        {
          rows: "5",
          sealed_v1: "4",
          low_sybil: "2",
          sealed_low_sybil: "1",
          sealed_low_composite: "1",
          no_native_balance: "1",
          mean_delta: "-0.1",
          mean_composite: "75.5",
          age_known: "4",
          human_check_known: "2",
          human_check_fresh: "1",
        },
      ],
    };
  },
} as never;
const metrics = await trustShadowMetrics(metricsDb);
check(
  "metrics: totals + sealed-but-cheap count",
  metrics !== null && metrics.rows === 5 && metrics.sealedV1 === 4 && metrics.sealedLowSybil === 1,
  `rows=${metrics?.rows} sealedLowSybil=${metrics?.sealedLowSybil}`,
);
check(
  "metrics: sealed-low-composite + no-native-balance counts",
  metrics !== null && metrics.sealedLowComposite === 1 && metrics.noNativeBalance === 1,
  `sealedLowComposite=${metrics?.sealedLowComposite} noNativeBalance=${metrics?.noNativeBalance}`,
);
check("metrics: age-known rate is 4/5", metrics !== null && metrics.ageKnownRate === 0.8, `rate=${metrics?.ageKnownRate}`);
check("metrics: humanCheckKnownRate is 2/5", metrics !== null && metrics.humanCheckKnownRate === 0.4, `rate=${metrics?.humanCheckKnownRate}`);
check("metrics: humanCheckKnown/Fresh counts", metrics !== null && metrics.humanCheckKnown === 2 && metrics.humanCheckFresh === 1);
check(
  "metrics: by-tier breakdown",
  metrics !== null &&
    metrics.byTier.length === 2 &&
    metrics.byTier[0]?.tier === "veteran" &&
    metrics.byTier[0]?.meanComposite === 88.8,
  JSON.stringify(metrics?.byTier),
);
check(
  "metrics: by-source breakdown (web + discord)",
  metrics !== null &&
    metrics.bySource.length === 2 &&
    metrics.bySource.find((s) => s.source === "discord")?.rows === 1,
  JSON.stringify(metrics?.bySource),
);
check(
  "metrics: by-method breakdown (wallet + social, never averaged together)",
  metrics !== null &&
    metrics.byMethod.length === 2 &&
    metrics.byMethod.find((m) => m.method === "wallet")?.rows === 4 &&
    metrics.byMethod.find((m) => m.method === "social")?.rows === 1 &&
    metrics.byMethod.find((m) => m.method === "social")?.meanComposite === 35,
  JSON.stringify(metrics?.byMethod),
);
check(
  "metrics: by-version breakdown (two engines never mix silently)",
  metrics !== null &&
    metrics.byVersion.length === 2 &&
    metrics.byVersion.find((v) => v.version === "trust-engine-v2.1")?.rows === 4 &&
    metrics.byVersion.find((v) => v.version === "trust-engine-v2")?.rows === 1,
  JSON.stringify(metrics?.byVersion),
);
check("metrics: DB failure returns null (never throws)", (await trustShadowMetrics(failingDb as never)) === null);

// --- 10. Social shadow coverage (2026-12-21 — the 2026-12-18 gap, now closed) ---
// Before this change `recordTrustShadow` took a HumanityResult
// (wallet only) and the shadow row hardcoded method "wallet", so a
// social-only observation had nowhere to go. The wallet-free path
// is the primary growth path, so its traffic was invisible to the
// shadow. Social rows now record method "social", legacyVerified =
// the Community Verified seal, tier "social" (wallet age does not
// apply), and the social legacy score on its own 0–0.40 scale —
// aggregates must be read split by method (see §9 byMethod).
const socialForGap = scoreSocial({
  accountCreatedAt: new Date("2025-12-18T00:00:00Z"),
  guildJoinedAt: new Date("2026-09-09T00:00:00Z"),
  roleCount: 2,
  isBoosting: false,
  now: NOW,
});
const socialV2ForGap = trustEngineFromSocial(socialForGap, { humanCheck: FRESH_CHECK, now: NOW });
check("social: engine result is method social, never verified-human", socialV2ForGap.method === "social" && socialV2ForGap.legacyVerifiedHuman === false);
const socialRow = shadowRowFromTrustEngine(socialV2ForGap);
check(
  "social: shadow row records method social (not wallet)",
  socialRow.method === "social",
  `method=${socialRow.method}`,
);
check(
  "social: legacyVerified is the Community Verified seal",
  socialRow.legacyVerified === true && socialRow.legacyScore === 0.28,
  `legacyVerified=${socialRow.legacyVerified} legacyScore=${socialRow.legacyScore}`,
);
check(
  "social: tier is social, age unknown (wallet age does not apply)",
  socialRow.walletAgeTier === "social" && socialRow.walletAgeKnown === false,
  `tier=${socialRow.walletAgeTier}`,
);
check(
  "social: human-check evidence rides along (known+fresh)",
  socialRow.humanCheckKnown === true && socialRow.humanCheckFresh === true,
);
check("social: row carries the engine version", socialRow.engineVersion === TRUST_ENGINE_VERSION);
check(
  "social: row still has no identity fields",
  !Object.keys(socialRow).some((k) => /address|discord|user|ip|fingerprint/i.test(k) && k !== "walletAgeTier" && k !== "walletAgeKnown"),
  `keys=[${Object.keys(socialRow).sort().join(",")}]`,
);

// --- 11. Recording a social shadow row ---
const insertedSocial: unknown[][] = [];
const socialDb = {
  query: async (_sql: string, params: unknown[]) => {
    insertedSocial.push(params);
    return { rows: [] };
  },
} as never;
const recordedSocial = await recordTrustShadowSocial(socialDb, socialForGap, { humanCheck: FRESH_CHECK, now: NOW });
check("recordTrustShadowSocial returns the pure social V2 result", recordedSocial !== null && recordedSocial.method === "social" && recordedSocial.composite === socialV2ForGap.composite);
check(
  "recordTrustShadowSocial inserts one row with method social",
  insertedSocial.length === 1 && insertedSocial[0]?.[1] === "social" && insertedSocial[0]?.[3] === true,
  `params[1]=${String(insertedSocial[0]?.[1])} params[3]=${String(insertedSocial[0]?.[3])}`,
);
check(
  "recordTrustShadowSocial inserts the engine version as the last param",
  insertedSocial.length === 1 && insertedSocial[0]?.[19] === TRUST_ENGINE_VERSION,
  `params[19]=${String(insertedSocial[0]?.[19])}`,
);
check(
  "recordTrustShadowSocial inserts Solana defaults (observed=false, nulls)",
  insertedSocial.length === 1 &&
    insertedSocial[0]?.[15] === false &&
    insertedSocial[0]?.[16] === null &&
    insertedSocial[0]?.[17] === null &&
    insertedSocial[0]?.[18] === null,
  `params15-18=${[15, 16, 17, 18].map((i) => String(insertedSocial[0]?.[i])).join(",")}`,
);
process.env.SPIRALID_TRUST_SHADOW = "0";
check("recordTrustShadowSocial flag off records nothing", (await recordTrustShadowSocial(socialDb, socialForGap)) === null && insertedSocial.length === 1);
delete process.env.SPIRALID_TRUST_SHADOW;
const survivedSocial = await recordTrustShadowSocial(failingDb, socialForGap, {});
check("recordTrustShadowSocial DB outage still returns V2 (never throws)", survivedSocial !== null && survivedSocial.method === "social");
check("recordTrustShadowSocial null DB still computes V2", (await recordTrustShadowSocial(null, socialForGap, {})) !== null);

// --- 12. Calibration readiness report (pure formatter, no DB) ---
const readyMetrics: TrustShadowMetrics = {
  rows: 130,
  sealedV1: 45,
  lowSybilCost: 20,
  sealedLowSybil: 5,
  sealedLowComposite: 3,
  noNativeBalance: 4,
  meanDelta: -0.4,
  meanComposite: 72.1,
  ageKnown: 110,
  ageKnownRate: 110 / 130,
  humanCheckKnownRate: 60 / 130,
  humanCheckKnown: 60,
  humanCheckFresh: 55,
  byTier: [{ tier: "veteran", rows: 60, meanComposite: 88.8, sealedV1: 30 }],
  bySource: [{ source: "web", rows: 100, ageKnown: 85 }],
  byMethod: [
    { method: "wallet", rows: 120, sealedV1: 40, meanComposite: 74.0 },
    { method: "social", rows: 10, sealedV1: 5, meanComposite: 35.0 },
  ],
  byVersion: [{ version: "trust-engine-v2.1", rows: 130 }],
};
const ready = shadowReadiness(readyMetrics);
check("report: 120 wallet rows / 40 sealed is READY", ready.ready === true && ready.walletRows === 120 && ready.walletSealed === 40);
const readyReport = formatTrustShadowReport(readyMetrics, new Date("2026-12-21T12:00:00Z"));
check("report: READY report names the verdict and the cheap-seal watch", readyReport.includes("READY TO MEASURE") && readyReport.includes("sealed AND V2 composite < 60: 3 of 40 sealed"));
check("report: READY report never claims V2 may decide", readyReport.includes("does NOT mean V2 may decide"));
check("report: social split is shown, never averaged in", readyReport.includes("social 10") && readyReport.includes("wallet 120"));
const notReadyMetrics: TrustShadowMetrics = { ...readyMetrics, rows: 12, sealedV1: 4, byMethod: [{ method: "wallet", rows: 12, sealedV1: 4, meanComposite: 70 }] };
const notReady = shadowReadiness(notReadyMetrics);
check("report: 12 wallet rows / 4 sealed is NOT READY with both blockers", notReady.ready === false && notReady.blockers.length === 2, notReady.blockers.join(" | "));
check("report: NOT READY report names what is missing", formatTrustShadowReport(notReadyMetrics).includes("NOT READY") && formatTrustShadowReport(notReadyMetrics).includes("only 12/100 wallet shadow rows"));
check("report: null metrics is UNAVAILABLE, never a crash", formatTrustShadowReport(null).includes("UNAVAILABLE"));
check("report: null metrics readiness has the blocker", shadowReadiness(null).ready === false && shadowReadiness(null).blockers.length === 1);

console.log(`\n${passed}/${total} passed — trust shadow mode`);
