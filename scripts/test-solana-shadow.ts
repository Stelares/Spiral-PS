/**
 * Phase 8 — Solana shadow-first tests.
 *
 * Fixtures only: no network, no real API key, no Alchemy account.
 * A stub `fetch` answers `getBalance`, `getSignaturesForAddress`
 * and (when needed) `getTransaction` from canned data, so the
 * shadow read, the observation, and the shadow wiring are all
 * exercised without leaving the process.
 *
 * Covers:
 *  (a) a Solana address produces shadow signals:
 *      - base58 validation (repo fixture address + system program
 *        valid; EVM address, bad alphabet, wrong length invalid);
 *      - the shadow read: balance + newest 1000 signatures, wallet
 *        age from the oldest signature's blockTime, `getTransaction`
 *        fallback only when that blockTime is missing;
 *      - unavailable without a key, invalid address, RPC failure
 *        — all throw SolanaShadowError, never leaking the key;
 *      - the observation carries the numbers + the what-if at the
 *        suggested cap 18, still `live: false`, `points: 0`;
 *      - `recordTrustShadow` with a Solana address inserts the
 *        Solana columns, attaches the observation to V2, extends
 *        the aggregate log line, and surfaces it in the
 *        experimental response field — and a failing reader still
 *        degrades to "not observed" without touching V1;
 *  (b) the live score/seal is UNCHANGED with Solana on vs off:
 *      - the adapter stays `live: false`, cap/scale null, not in
 *        the registry, `fetchSignal` throws, contribution 0;
 *      - `scoreFromSignals` is identical with and without a
 *        Solana key in the raw signals;
 *      - `humanityScore` for a known wallet never asks the
 *        fetcher for "solana";
 *      - `recordTrustShadow` returns identical legacyScore /
 *        legacyVerified / composite with and without a Solana
 *        address, and inserts identical legacy params — only the
 *        Solana columns differ;
 *      - the shadow what-if is capped at 18 by construction, so
 *        Solana alone can never reach the 50-point seal bar.
 *
 * NOT covered here (needs the live key, never present locally):
 * the Alchemy Solana endpoint itself. The deploy-time check is
 * in the footer: POST /api/auth/verify with a real Solana
 * address + experimentalTrustV2, then read the shadow row/log.
 *
 * Run: bun scripts/test-solana-shadow.ts
 */
import {
  ChainAdapterUnavailableError,
  type RawSignal,
} from "../lib/chain-adapter";
import {
  SOLANA_NOT_LIVE_MESSAGE,
  SOLANA_SHADOW_CAP_SUGGESTED,
  fetchSolanaShadowSignal,
  isSolanaAddress,
  solanaAdapter,
  solanaScoreContribution,
  solanaShadowObservation,
  solanaShadowPoints,
  SolanaShadowError,
  type SolanaShadowSignal,
} from "../lib/adapters/solana";
import {
  chainAdapterRegistry,
  humanityScore,
  scoreFromAdapterSignals,
  scoreFromSignals,
} from "../lib/score";
import { trustEngineFromWallet } from "../lib/trust-engine";
import {
  experimentalTrustV2Field,
  recordTrustShadow,
} from "../lib/trust-shadow";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const deepEqual = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

// Repo fixture address (scripts/test-chain-adapter.ts) + the
// Solana system program address (32 zero bytes). Neither is a
// real user address: both are format-valid fixtures only, and
// every read below is stubbed — no network ever happens.
const SOLANA_FIXTURE = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const SOLANA_SYSTEM_PROGRAM = "11111111111111111111111111111111";
// Dev's EVM wallet (docs/MEMORY.md) — the known wallet for the
// live-score-unchanged proof. EVM, not Solana: it must never be
// treated as a Solana address.
const DEV_EVM_WALLET = "0x79C1c88ad1B22d0745929865402feDf78b9dd12b";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.UTC(2026, 11, 26, 12, 0, 0);
const NOW_S = NOW_MS / 1000;
const FAKE_KEY = "test-key-123";

// --- (a1) address validation ---
check("isSolanaAddress accepts the repo fixture address", isSolanaAddress(SOLANA_FIXTURE));
check("isSolanaAddress accepts the system program address", isSolanaAddress(SOLANA_SYSTEM_PROGRAM));
check("isSolanaAddress rejects an EVM address", !isSolanaAddress(DEV_EVM_WALLET));
check("isSolanaAddress rejects bad alphabet (0/O/I/l)", !isSolanaAddress("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFi0"));
check("isSolanaAddress rejects too-short input", !isSolanaAddress("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusV"));
check("isSolanaAddress rejects too-long input", !isSolanaAddress(`${SOLANA_FIXTURE}Fin`));
check("isSolanaAddress rejects non-strings", !isSolanaAddress(null) && !isSolanaAddress(42));

// --- (a2) the shadow read, stubbed ---
type RpcResponder = (method: string, params: unknown[]) => unknown;

function stubFetch(responder: RpcResponder, calls: string[]) {
  return (async (_url: string, init: { body: string }) => {
    const payload = JSON.parse(init.body) as { method: string; params: unknown[] };
    calls.push(payload.method);
    return {
      ok: true,
      status: 200,
      json: async () => ({ result: responder(payload.method, payload.params) }),
    };
  }) as unknown as typeof fetch;
}

const sigsWithAge = [
  { signature: "sig-newest", blockTime: NOW_S - 10 * 86_400 },
  { signature: "sig-middle", blockTime: NOW_S - 200 * 86_400 },
  { signature: "sig-oldest", blockTime: NOW_S - 400 * 86_400 },
];
const responderWithAge: RpcResponder = (method) => {
  if (method === "getBalance") return { value: 1_000_000 };
  if (method === "getSignaturesForAddress") return sigsWithAge;
  throw new Error(`unexpected method ${method}`);
};

const callsHappy: string[] = [];
const signalHappy = await fetchSolanaShadowSignal(SOLANA_FIXTURE, {
  apiKey: FAKE_KEY,
  fetchImpl: stubFetch(responderWithAge, callsHappy),
  nowMs: NOW_MS,
});
check(
  "shadow read: balance + 3 signatures, age 400 days from oldest blockTime",
  signalHappy.txCount === 3 && signalHappy.hasBalance === true && signalHappy.walletAgeDays === 400,
  JSON.stringify(signalHappy),
);
check(
  "shadow read: no getTransaction call when the oldest blockTime is present (2 calls)",
  deepEqual(callsHappy, ["getBalance", "getSignaturesForAddress"]),
  callsHappy.join(","),
);

// Oldest blockTime missing → getTransaction fallback (3rd call).
const sigsNoAge = [
  { signature: "sig-newest", blockTime: NOW_S - 10 * 86_400 },
  { signature: "sig-oldest", blockTime: null },
];
const responderFallback: RpcResponder = (method, params) => {
  if (method === "getBalance") return { value: 0 };
  if (method === "getSignaturesForAddress") return sigsNoAge;
  if (method === "getTransaction") {
    check(
      "shadow read fallback: getTransaction fetches the OLDEST signature",
      (params[0] as string) === "sig-oldest",
      String(params[0]),
    );
    return { blockTime: NOW_S - 400 * 86_400 };
  }
  throw new Error(`unexpected method ${method}`);
};
const callsFallback: string[] = [];
const signalFallback = await fetchSolanaShadowSignal(SOLANA_FIXTURE, {
  apiKey: FAKE_KEY,
  fetchImpl: stubFetch(responderFallback, callsFallback),
  nowMs: NOW_MS,
});
check(
  "shadow read fallback: age 400 days via getTransaction, zero balance read",
  signalFallback.txCount === 2 && signalFallback.hasBalance === false && signalFallback.walletAgeDays === 400,
  JSON.stringify(signalFallback),
);
check(
  "shadow read fallback: exactly 3 calls",
  deepEqual(callsFallback, ["getBalance", "getSignaturesForAddress", "getTransaction"]),
  callsFallback.join(","),
);

// Empty history → 0 signatures, unknown age, no third call.
const responderEmpty: RpcResponder = (method) => {
  if (method === "getBalance") return { value: 0 };
  if (method === "getSignaturesForAddress") return [];
  throw new Error(`unexpected method ${method}`);
};
const callsEmpty: string[] = [];
const signalEmpty = await fetchSolanaShadowSignal(SOLANA_FIXTURE, {
  apiKey: FAKE_KEY,
  fetchImpl: stubFetch(responderEmpty, callsEmpty),
  nowMs: NOW_MS,
});
check(
  "shadow read: empty history is a successful read (0 tx, unknown age)",
  signalEmpty.txCount === 0 && signalEmpty.hasBalance === false && signalEmpty.walletAgeDays === null,
  JSON.stringify(signalEmpty),
);
check("shadow read: empty history makes 2 calls", callsEmpty.length === 2);

// Failures: no key, invalid address, RPC error — all
// SolanaShadowError, never leaking the key.
const savedKey = process.env.SPIRALID_ALCHEMY_API_KEY;
delete process.env.SPIRALID_ALCHEMY_API_KEY;
let noKeyError: unknown = null;
try {
  await fetchSolanaShadowSignal(SOLANA_FIXTURE, { fetchImpl: stubFetch(responderWithAge, []) });
} catch (err) {
  noKeyError = err;
}
check(
  "shadow read without a key throws SolanaShadowError (nothing fetched)",
  noKeyError instanceof SolanaShadowError && /SPIRALID_ALCHEMY_API_KEY/.test(noKeyError.message),
  noKeyError instanceof Error ? noKeyError.message : String(noKeyError),
);
if (savedKey !== undefined) process.env.SPIRALID_ALCHEMY_API_KEY = savedKey;

let badAddressError: unknown = null;
try {
  await fetchSolanaShadowSignal(DEV_EVM_WALLET, { apiKey: FAKE_KEY, fetchImpl: stubFetch(responderWithAge, []) });
} catch (err) {
  badAddressError = err;
}
check(
  "shadow read with an EVM address throws SolanaShadowError",
  badAddressError instanceof SolanaShadowError,
  badAddressError instanceof Error ? badAddressError.message : String(badAddressError),
);

const failingFetch = (async () => ({
  ok: false,
  status: 429,
  json: async () => ({}),
})) as unknown as typeof fetch;
let rpcError: unknown = null;
try {
  await fetchSolanaShadowSignal(SOLANA_FIXTURE, { apiKey: FAKE_KEY, fetchImpl: failingFetch });
} catch (err) {
  rpcError = err;
}
check(
  "shadow read on HTTP 429 throws SolanaShadowError naming the method/status, never the key",
  rpcError instanceof SolanaShadowError &&
    /getBalance/.test(rpcError.message) &&
    !rpcError.message.includes(FAKE_KEY),
  rpcError instanceof Error ? rpcError.message : String(rpcError),
);

// --- (a3) observation + what-if points ---
const unobserved = solanaShadowObservation();
check("observation (no signal): adapterId solana", unobserved.adapterId === "solana");
check("observation (no signal): live false, points 0", unobserved.live === false && unobserved.points === 0);
check(
  "observation (no signal): reason is the shared not-live message",
  unobserved.reason === SOLANA_NOT_LIVE_MESSAGE,
);
check(
  "observation (no signal): unobserved, all fields null",
  unobserved.observed === false &&
    unobserved.txCount === null &&
    unobserved.hasBalance === null &&
    unobserved.walletAgeDays === null &&
    unobserved.shadowPoints === null,
);
check(
  "shadow what-if: 42 txs -> 14.6 at the suggested cap 18",
  solanaShadowPoints({ txCount: 42, hasBalance: true, walletAgeDays: 400 }) === 14.6,
);
check(
  "shadow what-if: 3 txs -> 2.0",
  solanaShadowPoints({ txCount: 3, hasBalance: true, walletAgeDays: 400 }) === 2,
);
check("shadow what-if: 0 txs -> 0", solanaShadowPoints({ txCount: 0, hasBalance: false, walletAgeDays: null }) === 0);
check(
  "shadow what-if: saturates at the suggested cap 18, never near the 50 seal bar",
  solanaShadowPoints({ txCount: 100_000, hasBalance: true, walletAgeDays: 900 }) === SOLANA_SHADOW_CAP_SUGGESTED &&
    SOLANA_SHADOW_CAP_SUGGESTED < 50,
);
const observed = solanaShadowObservation(signalHappy);
check(
  "observation (signal): observed, numbers carried, still live false / points 0",
  observed.observed === true &&
    observed.txCount === 3 &&
    observed.hasBalance === true &&
    observed.walletAgeDays === 400 &&
    observed.shadowPoints === 2 &&
    observed.live === false &&
    observed.points === 0,
  JSON.stringify(observed),
);

// --- (a4) shadow wiring: recordTrustShadow with a Solana address ---
const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const rawSignals = (patch: Record<string, Partial<RawSignal>>) => {
  const raw = structuredClone(empty);
  for (const [id, p] of Object.entries(patch)) Object.assign(raw[id], p);
  return raw;
};
const withSignals = (patch: Record<string, Partial<RawSignal>>) => scoreFromSignals(rawSignals(patch));
const live = withSignals({
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});
const pureV2 = trustEngineFromWallet(live);

const stubReader = async (_address: string): Promise<SolanaShadowSignal> => signalHappy;
const inserted: unknown[][] = [];
const fakeDb = {
  query: async (_sql: string, params: unknown[]) => {
    inserted.push(params);
    return { rows: [] };
  },
} as never;

const seen: string[] = [];
const realInfo = console.info;
console.info = (...args: unknown[]) => {
  seen.push(args.map(String).join(" "));
};
const recorded = await recordTrustShadow(fakeDb, live, {
  solanaAddress: SOLANA_FIXTURE,
  solanaReader: stubReader,
  experimental: true,
  scoreUpdatedAt: new Date(NOW_MS),
});
console.info = realInfo;

check("shadow wiring: returns V2", recorded !== null);
check(
  "shadow wiring: V2 carries the attached Solana observation",
  recorded?.solanaShadow?.observed === true &&
    recorded?.solanaShadow?.txCount === 3 &&
    recorded?.solanaShadow?.walletAgeDays === 400 &&
    recorded?.solanaShadow?.shadowPoints === 2 &&
    recorded?.solanaShadow?.live === false &&
    recorded?.solanaShadow?.points === 0,
  JSON.stringify(recorded?.solanaShadow),
);
check("shadow wiring: inserts exactly one row", inserted.length === 1, `inserts=${inserted.length}`);
check(
  "shadow wiring: row carries the Solana columns (params 15-18)",
  inserted[0]?.[15] === true &&
    inserted[0]?.[16] === 3 &&
    inserted[0]?.[17] === 400 &&
    inserted[0]?.[18] === 2,
  `params15-18=${[15, 16, 17, 18].map((i) => String(inserted[0]?.[i])).join(",")}`,
);
check(
  "shadow wiring: row still inserts the engine version last (param 19)",
  inserted[0]?.[19] === pureV2.version,
  `params[19]=${String(inserted[0]?.[19])}`,
);
check(
  "shadow wiring: inserted params contain no address-like value",
  inserted[0]?.every((p) => typeof p !== "string" || (!/^0x[a-fA-F0-9]{40}$/.test(p) && p !== SOLANA_FIXTURE)) === true,
);
const shadowLines = seen.filter((l) => l.startsWith("[trust-shadow] experimental"));
check("shadow wiring: exactly one aggregate log line", shadowLines.length === 1, `lines=${shadowLines.length}`);
check(
  "shadow wiring: log line carries the observed Solana numbers, no address",
  /solanaLive=false solanaPoints=0 solanaObserved=true solanaTxCount=3 solanaAgeDays=400 solanaShadowPoints=2$/.test(
    shadowLines[0] ?? "",
  ) && !(shadowLines[0] ?? "").includes(SOLANA_FIXTURE),
  shadowLines[0] ?? "",
);
const field = experimentalTrustV2Field(recorded!);
check(
  "shadow wiring: experimental response field surfaces the Solana observation",
  (field.solanaShadow as { observed?: boolean } | undefined)?.observed === true,
);
check(
  "shadow wiring: experimental field still carries no decision fields",
  !("score" in field) && !("isVerified" in field) && !("seal" in field),
);

// Failing reader → "not observed", V1 untouched.
const failingReader = async (_address: string): Promise<SolanaShadowSignal> => {
  throw new Error("simulated Alchemy outage");
};
const insertedFail: unknown[][] = [];
const failDb = {
  query: async (_sql: string, params: unknown[]) => {
    insertedFail.push(params);
    return { rows: [] };
  },
} as never;
const recordedFail = await recordTrustShadow(failDb, live, {
  solanaAddress: SOLANA_FIXTURE,
  solanaReader: failingReader,
});
check(
  "shadow wiring: failing reader still returns V2 (never throws)",
  recordedFail !== null && recordedFail.composite === pureV2.composite,
);
check(
  "shadow wiring: failing reader inserts observed=false, nulls",
  insertedFail.length === 1 &&
    insertedFail[0]?.[15] === false &&
    insertedFail[0]?.[16] === null &&
    insertedFail[0]?.[17] === null &&
    insertedFail[0]?.[18] === null,
);
check(
  "shadow wiring: failing reader attaches an unobserved observation with a reason",
  recordedFail?.solanaShadow?.observed === false &&
    typeof recordedFail?.solanaShadow?.reason === "string" &&
    (recordedFail?.solanaShadow?.reason.length ?? 0) > 0,
);

// Invalid Solana address → no fetch, unobserved.
let readerCalled = false;
const countingReader = async (_address: string): Promise<SolanaShadowSignal> => {
  readerCalled = true;
  return signalHappy;
};
const recordedInvalid = await recordTrustShadow(null, live, {
  solanaAddress: DEV_EVM_WALLET,
  solanaReader: countingReader,
});
check(
  "shadow wiring: invalid Solana address fetches nothing, observation unobserved",
  readerCalled === false &&
    recordedInvalid?.solanaShadow?.observed === false &&
    /invalid Solana address/i.test(recordedInvalid?.solanaShadow?.reason ?? ""),
);

// No Solana address → no observation attached, V2 byte-identical.
// NOTE: when recordTrustShadow is called with solanaAddress and
// a stub reader, the observation attaches to the result object —
// but here we also assert that the no-solana result matches the
// pure engine result exactly (JSON equality from
// scripts/test-trust-shadow.ts).
const recordedPlain = await recordTrustShadow(null, live, {});
check(
  "shadow wiring: no Solana address → V2 byte-identical to the pure engine result",
  recordedPlain !== null && JSON.stringify(recordedPlain) === JSON.stringify(pureV2),
);
check(
  "shadow wiring: no Solana address → no solanaShadow attached",
  recordedPlain?.solanaShadow === undefined,
);

// --- (b) the live score/seal is UNCHANGED with Solana on vs off ---
check(
  "live unchanged: solana adapter still not live, cap/scale null",
  solanaAdapter.live === false && solanaAdapter.cap === null && solanaAdapter.scale === null,
);
check(
  "live unchanged: solana is NOT in the live registry",
  !chainAdapterRegistry.has("solana") && chainAdapterRegistry.get("solana") === undefined,
);
let solanaError: unknown = null;
try {
  await solanaAdapter.fetchSignal(SOLANA_FIXTURE);
} catch (err) {
  solanaError = err;
}
check(
  "live unchanged: solana fetchSignal still throws ChainAdapterUnavailableError",
  solanaError instanceof ChainAdapterUnavailableError &&
    (solanaError as Error).message === SOLANA_NOT_LIVE_MESSAGE,
);
check(
  "live unchanged: solana contributes 0 points even for a huge signal",
  solanaScoreContribution({ txCount: 100_000, hasBalance: true }) === 0,
);
const solanaOnly = scoreFromAdapterSignals(
  [solanaAdapter],
  { solana: { txCount: 100_000, hasBalance: true } },
);
check(
  "live unchanged: solana-only adapter list scores 0 with 0 max points",
  solanaOnly.score === 0 && solanaOnly.breakdown[0].points === 0 && solanaOnly.breakdown[0].maxPoints === 0,
);
const evmRaw = rawSignals({ ethereum: { txCount: 60, hasBalance: true } });
const evmRawPlusSolana = { ...structuredClone(evmRaw), solana: { txCount: 100_000, hasBalance: true } };
check(
  "live unchanged: scoreFromSignals identical with and without a Solana key",
  deepEqual(scoreFromSignals(evmRawPlusSolana), scoreFromSignals(evmRaw)),
  `score=${scoreFromSignals(evmRaw).score}`,
);

// humanityScore for Dev's wallet: the stub fetcher must never be
// asked for "solana", and the score/seal must be the EVM-only one.
const askedIds: string[] = [];
const stubFetcher = async (networkId: string, _address: string): Promise<RawSignal> => {
  askedIds.push(networkId);
  if (networkId === "ethereum") return { txCount: 60, hasBalance: true };
  return { txCount: 0, hasBalance: false };
};
const devScore = await humanityScore(DEV_EVM_WALLET, stubFetcher);
check(
  "live unchanged: humanityScore never asks the fetcher for solana",
  !askedIds.includes("solana") && askedIds.length === 6,
  askedIds.join(","),
);
check(
  "live unchanged: Dev's wallet scores from EVM only (sealed on activity)",
  devScore.score === 0.56 && devScore.isVerified === true,
  `score=${devScore.score} verified=${devScore.isVerified}`,
);

// recordTrustShadow with vs without a Solana address: identical
// legacy score / seal / composite — only the Solana columns differ.
const insertedOff: unknown[][] = [];
const offDb = {
  query: async (_sql: string, params: unknown[]) => {
    insertedOff.push(params);
    return { rows: [] };
  },
} as never;
const recordedOff = await recordTrustShadow(offDb, live, {});
check(
  "live unchanged: legacy score identical with and without a Solana address",
  recorded !== null &&
    recordedOff !== null &&
    recorded.legacyScore === recordedOff.legacyScore &&
    recorded.legacyScore === live.score,
  `on=${recorded?.legacyScore} off=${recordedOff?.legacyScore} live=${live.score}`,
);
check(
  "live unchanged: legacy seal identical with and without a Solana address",
  recorded?.legacyVerifiedHuman === recordedOff?.legacyVerifiedHuman,
);
check(
  "live unchanged: V2 composite identical with and without a Solana address",
  recorded?.composite === recordedOff?.composite,
  `on=${recorded?.composite} off=${recordedOff?.composite}`,
);
check(
  "live unchanged: inserted legacy params identical, only Solana columns differ",
  inserted.length === 1 &&
    insertedOff.length === 1 &&
    inserted[0]?.[2] === insertedOff[0]?.[2] &&
    inserted[0]?.[3] === insertedOff[0]?.[3] &&
    inserted[0]?.[4] === insertedOff[0]?.[4] &&
    inserted[0]?.[15] === true &&
    insertedOff[0]?.[15] === false,
  `legacy=${String(inserted[0]?.[2])}/${String(inserted[0]?.[3])}`,
);

console.log(`\n${passed}/${total} passed — solana shadow-first`);
if (passed !== total) process.exitCode = 1;

/*
 * DEPLOY-TIME CHECK (coordinator, after deploy — needs the live key):
 *
 *  1. POST https://www.spiralid.com/api/auth/verify with a real
 *     signed verify (Dev's wallet) + body
 *     { ..., "solanaAddress": "<a real Solana address>",
 *       "experimentalTrustV2": true }.
 *     Expected: 200, `score`/`isVerified` identical to a verify
 *     WITHOUT solanaAddress, and
 *     `trustV2Experimental.solanaShadow` = { adapterId: "solana",
 *     live: false, points: 0, observed: true, txCount: <n>,
 *     hasBalance: <bool>, walletAgeDays: <n|null>,
 *     shadowPoints: <0..18> }.
 *  2. Vercel log line: `[trust-shadow] experimental ... solanaLive=false
 *     solanaPoints=0 solanaObserved=true solanaTxCount=<n> ...`.
 *  3. DB: SELECT solana_observed, solana_tx_count, solana_age_days,
 *     solana_shadow_points FROM v2_trust_shadow ORDER BY id DESC
 *     LIMIT 1; — the new row carries the numbers, never an address.
 *  4. Same verify WITHOUT solanaAddress: identical score/seal,
 *     solana_observed=false. No real Solana address exists in the
 *     repo — the live check needs one supplied (e.g. Dev's own
 *     Solana address, if he has one).
 */
