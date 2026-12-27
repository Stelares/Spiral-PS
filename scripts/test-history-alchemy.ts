/**
 * Phase 7 — Alchemy HistoryProvider tests.
 *
 * Fixtures only: no network, no real API key, no Alchemy account.
 * A stub `fetch` answers `alchemy_getAssetTransfers` (paginated)
 * and batched `eth_getTransactionReceipt` from canned data, so
 * the adapter, the feature derivation and the shadow wiring are
 * all exercised without leaving the process.
 *
 * Covers:
 *  - provider availability: missing key → unavailable, nothing
 *    fetched, everything abstains exactly as today;
 *  - transfers: pagination (pageKey followed, page cap),
 *    normalisation (hex block numbers, ISO timestamps, null `to`
 *    for contract creation, unparseable transfers dropped),
 *    outgoing+incoming merge with self-transfer de-duplication;
 *  - receipts: sampled to the 20 most recent per chain, single
 *    batched call, gas/gas-price parsing, missing receipts
 *    skipped, failed batch → empty sample (gas abstains);
 *  - derived features: first funder (hash only), last/first
 *    activity, dormancy + recent count, bridge share over the
 *    known-bridge set, gas means per period;
 *  - shadow wiring: history-fed experimental signals raise the
 *    detectors that the data supports, V1 composite/legacy score
 *    are identical with and without history, the aggregate log
 *    line format is unchanged, a failing provider degrades to
 *    "unknown", and no raw address / tx hash ever appears in the
 *    derived features;
 *  - the key never leaks: error messages name the chain and the
 *    HTTP status only, never the key or the request URL.
 *
 * Run: bun scripts/test-history-alchemy.ts
 */
import { createAlchemyHistoryProvider } from "../lib/history/alchemy";
import {
  deriveHistoryFeatures,
  fetchHistoryFeatures,
  historyFeaturesToExperimentalInput,
  knownBridgeName,
  HistoryProviderError,
  type HistoryProvider,
  type HistoryTransfer,
} from "../lib/history-provider";
import { computeExperimentalSignals, trustEngineFromWallet } from "../lib/trust-engine";
import { recordTrustShadow } from "../lib/trust-shadow";
import { hashIdentifier } from "../lib/sybil-cluster";
import { scoreFromSignals, type RawSignal } from "../lib/score";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.UTC(2026, 11, 26, 12, 0, 0);
const daysAgoIso = (n: number) => new Date(NOW_MS - n * DAY_MS).toISOString();

const WALLET = "0x1111111111111111111111111111111111111111";
const FUNDER = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";
const BRIDGE_OP = "0x99c9fc46df938bd917bd7b4c7cd93d313b519e03";
const GWEI_10 = "0x2540be400"; // 10 gwei in wei
const GWEI_20 = "0x4a817c800"; // 20 gwei in wei
const GWEI_40 = "0x9502f9000"; // 40 gwei in wei
const GAS_21000 = "0x5208";

type RawTransfer = {
  hash: string;
  from: string;
  to: string | null;
  value: number;
  category: string;
  blockNum: string;
  metadata: { blockTimestamp: string };
};

function rawTransfer(
  hash: string,
  from: string,
  to: string | null,
  daysAgo: number,
  blockNum: number,
): RawTransfer {
  return {
    hash,
    from,
    to,
    value: 0.5,
    category: "external",
    blockNum: `0x${blockNum.toString(16)}`,
    metadata: { blockTimestamp: daysAgoIso(daysAgo) },
  };
}

function rawReceipt(gasPriceHex: string) {
  return { gasUsed: GAS_21000, effectiveGasPrice: gasPriceHex };
}

// --- Scenario A (ethereum): dormant wallet wakes up bridging ---
// 6 old txs (400–405 days ago, 10 gwei) + 10 recent txs (1–10 days
// ago, 40 gwei, all to the Optimism bridge). Earliest tx is an
// incoming transfer from FUNDER (the first funder). One old tx is
// a self-transfer, listed in BOTH directions to test de-dup.
const A_OLD: RawTransfer[] = [
  rawTransfer("0xaaa0000000000000000000000000000000000000000000000000000000000001", FUNDER, WALLET, 405, 19000000),
  rawTransfer("0xaaa0000000000000000000000000000000000000000000000000000000000002", WALLET, WALLET, 404, 19000001),
  rawTransfer("0xaaa0000000000000000000000000000000000000000000000000000000000003", WALLET, BRIDGE_OP, 403, 19000002),
  rawTransfer("0xaaa0000000000000000000000000000000000000000000000000000000000004", WALLET, BRIDGE_OP, 402, 19000003),
  rawTransfer("0xaaa0000000000000000000000000000000000000000000000000000000000005", WALLET, BRIDGE_OP, 401, 19000004),
  rawTransfer("0xaaa0000000000000000000000000000000000000000000000000000000000006", WALLET, OTHER, 400, 19000005),
];
const A_RECENT: RawTransfer[] = Array.from({ length: 10 }, (_, i) =>
  rawTransfer(
    `0xaaa00000000000000000000000000000000000000000000000000000000000${(10 + i).toString(16).padStart(2, "0")}`,
    WALLET,
    BRIDGE_OP,
    10 - i,
    20000000 + i,
  ),
);
const A_FROM = [...A_OLD.slice(1), ...A_RECENT]; // outgoing (incl. self-transfer)
const A_TO = [A_OLD[0], A_OLD[1]]; // incoming (incl. self-transfer)
const A_RECEIPTS: Record<string, { gasUsed: string; effectiveGasPrice: string }> = {};
for (const t of A_OLD) A_RECEIPTS[t.hash] = rawReceipt(GWEI_10);
for (const t of A_RECENT) A_RECEIPTS[t.hash] = rawReceipt(GWEI_40);

// --- Scenario B (polygon): quiet wallet, 59–60 days idle ---
const B_TRANSFERS: RawTransfer[] = [
  rawTransfer("0xbbb0000000000000000000000000000000000000000000000000000000000001", WALLET, OTHER, 60, 60000000),
  // Contract creation: `to` is null — must normalise, not crash.
  rawTransfer("0xbbb0000000000000000000000000000000000000000000000000000000000002", WALLET, null, 59, 60000001),
];
const B_RECEIPTS: Record<string, { gasUsed: string; effectiveGasPrice: string } | null> = {
  "0xbbb0000000000000000000000000000000000000000000000000000000000001": rawReceipt(GWEI_20),
  "0xbbb0000000000000000000000000000000000000000000000000000000000002": null, // pending: no receipt
};

// --- Fixture fetch -------------------------------------------------------
// The stub answers from canned per-chain data. It tells chains apart
// from the request URL subdomain (eth-mainnet / polygon-mainnet / …),
// exactly like the real Alchemy endpoints — so the multi-chain
// orchestrator is exercised for real. It never touches the network
// and never sees a real key.
const SUBDOMAIN_TO_CHAIN: Record<string, string> = {
  "eth-mainnet": "ethereum",
  "polygon-mainnet": "polygon",
  "base-mainnet": "base",
  "arb-mainnet": "arbitrum",
  "opt-mainnet": "optimism",
  "polygon-amoy": "polygon-amoy",
};

function chainFromUrl(url: string): string {
  const m = /^https:\/\/([a-z0-9-]+)\.g\.alchemy\.com\//.exec(url);
  return (m !== null ? SUBDOMAIN_TO_CHAIN[m[1]] : undefined) ?? "ethereum";
}

interface FixtureOpts {
  chains: Record<string, { from: RawTransfer[]; to: RawTransfer[]; receipts: Record<string, unknown> }>;
  pageSize?: number;
  failTransfersStatus?: number;
  failReceipts?: boolean;
}

function makeFixtureFetch(opts: FixtureOpts) {
  const pageSize = opts.pageSize ?? 10;
  const calls: Array<{ url: string; body: unknown }> = [];
  const stub = async (url: string, init: { body?: string }) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    const chainId = chainFromUrl(url);
    if (Array.isArray(body)) {
      // Batched eth_getTransactionReceipt.
      if (opts.failReceipts) return { ok: false, status: 500, json: async () => ({}) };
      const receipts = opts.chains[chainId]?.receipts ?? {};
      const results = body.map((entry: { id: number; params: [string] }) => {
        const hash = entry.params[0].toLowerCase();
        const receipt = receipts[hash] as { gasUsed: string; effectiveGasPrice: string } | null | undefined;
        return {
          jsonrpc: "2.0",
          id: entry.id,
          result:
            receipt === null || receipt === undefined
              ? null
              : { transactionHash: hash, gasUsed: receipt.gasUsed, effectiveGasPrice: receipt.effectiveGasPrice },
        };
      });
      return { ok: true, status: 200, json: async () => results };
    }
    const params = body?.params?.[0] as Record<string, unknown> | undefined;
    const method = body?.method as string | undefined;
    if (method !== "alchemy_getAssetTransfers" || !params) {
      return { ok: false, status: 400, json: async () => ({ error: { code: -32601, message: "method not found" } }) };
    }
    if (opts.failTransfersStatus !== undefined) {
      return { ok: false, status: opts.failTransfersStatus, json: async () => ({}) };
    }
    const direction = params.fromAddress !== undefined ? "from" : "to";
    const list = (opts.chains[chainId]?.[direction] ?? []) as RawTransfer[];
    const pageKey = params.pageKey as string | undefined;
    const pageIndex = pageKey === undefined ? 0 : Number.parseInt(pageKey.slice(1), 10) - 1;
    const start = pageIndex * pageSize;
    const items = list.slice(start, start + pageSize);
    const hasMore = start + pageSize < list.length;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        result: {
          transfers: items,
          ...(hasMore ? { pageKey: `p${pageIndex + 2}` } : {}),
        },
      }),
    };
  };
  return { stub: stub as unknown as typeof fetch, calls };
}

const savedKey = process.env.SPIRALID_ALCHEMY_API_KEY;
delete process.env.SPIRALID_ALCHEMY_API_KEY;

// --- 1. Availability: no key → unavailable, nothing fetched ---------
const noKey = createAlchemyHistoryProvider();
check("no key: provider reports unavailable", noKey.available() === false);
check(
  "no key: reason names the env var",
  noKey.unavailableReason().includes("SPIRALID_ALCHEMY_API_KEY"),
);
let threwNoKey = false;
try {
  await noKey.getTransfers(WALLET, "ethereum");
} catch (e) {
  threwNoKey = e instanceof HistoryProviderError;
}
check("no key: getTransfers throws HistoryProviderError", threwNoKey);
const unavailable = await fetchHistoryFeatures(noKey, WALLET);
check(
  "no key: fetchHistoryFeatures reports unavailable",
  unavailable.available === false && unavailable.transfersSeen === 0,
);
check(
  "no key: experimental input from unavailable features is empty",
  Object.keys(historyFeaturesToExperimentalInput(unavailable)).length === 0,
);
const unknownExp = computeExperimentalSignals(62.5, historyFeaturesToExperimentalInput(unavailable));
check(
  "no key: experimental signals all unknown (abstain as today)",
  unknownExp.anomalies.flags.every((f) => f.dataKnown === false) &&
    unknownExp.decayedScore.decayFactor === 1 &&
    unknownExp.clusterFlag === null,
);

// --- 2. Key never leaks --------------------------------------------------
const FAKE_KEY = "test-key-DO-NOT-LEAK-123";
const failFetch = makeFixtureFetch({
  chains: { ethereum: { from: [], to: [], receipts: {} } },
  failTransfersStatus: 500,
});
const keyed = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: failFetch.stub });
check("fake key: provider reports available", keyed.available() === true);
let leakMessage = "";
try {
  await keyed.getTransfers(WALLET, "ethereum");
} catch (e) {
  leakMessage = e instanceof Error ? e.message : String(e);
}
check(
  "key never leaks: error names chain + status only",
  leakMessage.length > 0 && !leakMessage.includes(FAKE_KEY) && !leakMessage.includes("g.alchemy.com"),
  leakMessage,
);

// --- 3. Transfers: pagination, normalisation, de-dup --------------------
const ethFixture = makeFixtureFetch({
  chains: { ethereum: { from: A_FROM, to: A_TO, receipts: A_RECEIPTS } },
  pageSize: 10,
});
const eth = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: ethFixture.stub });
const transfers = await eth.getTransfers(WALLET, "ethereum");
check(
  "transfers: outgoing+incoming merged, self-transfer de-duplicated",
  transfers.length === 16,
  `got=${transfers.length}`,
);
check(
  "transfers: newest first",
  transfers[0].timestampMs >= transfers[transfers.length - 1].timestampMs,
);
check(
  "transfers: normalised fields (hash/from/to/value/timestamp/chain)",
  transfers.every(
    (t) =>
      t.hash.startsWith("0xaaa") &&
      t.from.length === 42 &&
      (t.to === null || t.to.length === 42) &&
      typeof t.value === "string" &&
      Number.isFinite(t.timestampMs) &&
      t.chainId === "ethereum" &&
      typeof t.blockNumber === "number",
  ),
);
check(
  "transfers: first funder transfer is the earliest incoming",
  transfers[transfers.length - 1].from === FUNDER.toLowerCase() &&
    transfers[transfers.length - 1].to === WALLET.toLowerCase(),
);
check(
  "transfers: pagination followed (2 pages on the outgoing side)",
  ethFixture.calls.filter((c) => {
    const b = c.body as { method?: string };
    return b?.method === "alchemy_getAssetTransfers";
  }).length === 3, // 2 outgoing pages + 1 incoming page
  `calls=${ethFixture.calls.length}`,
);

// Page cap: 25 outgoing transfers, 10/page → adapter stops after 2 pages.
const manyFrom: RawTransfer[] = Array.from({ length: 25 }, (_, i) =>
  rawTransfer(`0xccc${String(i).padStart(61, "0")}`, WALLET, OTHER, 25 - i, 21000000 + i),
);
const capFixture = makeFixtureFetch({
  chains: { ethereum: { from: manyFrom, to: [], receipts: {} } },
  pageSize: 10,
});
const capProvider = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: capFixture.stub });
const capped = await capProvider.getTransfers(WALLET, "ethereum");
check("transfers: page cap stops after 2 pages per direction", capped.length === 20, `got=${capped.length}`);

// Contract creation (`to: null`) normalises instead of crashing.
const polyFixture = makeFixtureFetch({
  chains: { polygon: { from: B_TRANSFERS, to: [], receipts: B_RECEIPTS } },
  pageSize: 10,
});
const poly = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: polyFixture.stub });
const polyTransfers = await poly.getTransfers(WALLET, "polygon");
check(
  "transfers: contract creation (to null) normalises",
  polyTransfers.length === 2 && polyTransfers.some((t) => t.to === null),
);

// Unparseable transfer (no timestamp) is dropped, not guessed.
const badFixture = makeFixtureFetch({
  chains: {
    ethereum: {
      from: [
        { ...rawTransfer("0xddd0000000000000000000000000000000000000000000000000000000000001", WALLET, OTHER, 5, 22000000), metadata: {} as { blockTimestamp: string } },
        rawTransfer("0xddd0000000000000000000000000000000000000000000000000000000000002", WALLET, OTHER, 4, 22000001),
      ],
      to: [],
      receipts: {},
    },
  },
  pageSize: 10,
});
const badProvider = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: badFixture.stub });
const badTransfers = await badProvider.getTransfers(WALLET, "ethereum");
check(
  "transfers: transfer without a parseable timestamp is dropped",
  badTransfers.length === 1 && badTransfers[0].hash.endsWith("02"),
  `got=${badTransfers.length}`,
);

// --- 4. Receipt sampling: cap 20, batched, parsed -----------------------
const manyReceipts: Record<string, { gasUsed: string; effectiveGasPrice: string }> = {};
const sampleTransfers: HistoryTransfer[] = Array.from({ length: 25 }, (_, i) => ({
  hash: `0xeee${String(i).padStart(61, "0")}`,
  from: WALLET,
  to: OTHER,
  value: "0.1",
  timestampMs: NOW_MS - (25 - i) * DAY_MS,
  blockNumber: 23000000 + i,
  chainId: "ethereum",
  category: "external",
}));
for (const t of sampleTransfers) manyReceipts[t.hash] = rawReceipt(GWEI_20);
const sampleFixture = makeFixtureFetch({
  chains: { ethereum: { from: [], to: [], receipts: manyReceipts } },
  pageSize: 100,
});
const sampleProvider = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: sampleFixture.stub });
const sample = await sampleProvider.getReceiptSample(sampleTransfers, "ethereum");
check("receipts: sampled to the 20 most recent per chain", sample.length === 20, `got=${sample.length}`);
check(
  "receipts: oldest sampled is 20 days ago, not 25",
  sample.every((r) => r.timestampMs !== null && r.timestampMs >= NOW_MS - 20 * DAY_MS) &&
    sample.some((r) => r.timestampMs === NOW_MS - 20 * DAY_MS),
);
check(
  "receipts: gas + gas price parsed (21000 gas, 20 gwei)",
  sample.every((r) => r.gasUsed === 21000 && r.effectiveGasPriceGwei === 20),
);
const batchCall = sampleFixture.calls.find((c) => Array.isArray(c.body));
check(
  "receipts: one batched JSON-RPC call (array payload)",
  batchCall !== undefined && Array.isArray(batchCall.body) && (batchCall.body as unknown[]).length === 20,
);
check(
  "receipts: batch entries are eth_getTransactionReceipt",
  Array.isArray(batchCall?.body) &&
    (batchCall.body as Array<{ method?: string }>).every((e) => e.method === "eth_getTransactionReceipt"),
);

// Missing receipt (null result) is skipped; failed batch → empty sample.
const polyReceipts = await poly.getReceiptSample(polyTransfers, "polygon");
check(
  "receipts: null receipt (pending tx) is skipped",
  polyReceipts.length === 1 && polyReceipts[0].effectiveGasPriceGwei === 20,
  `got=${polyReceipts.length}`,
);
const failReceiptFixture = makeFixtureFetch({
  chains: { ethereum: { from: [], to: [], receipts: A_RECEIPTS } },
  failReceipts: true,
});
const failReceiptProvider = createAlchemyHistoryProvider({
  apiKey: FAKE_KEY,
  fetchImpl: failReceiptFixture.stub,
});
const emptySample = await failReceiptProvider.getReceiptSample(transfers, "ethereum");
check("receipts: failed batch degrades to an empty sample", emptySample.length === 0);

// --- 5. Derived features (scenario A) ------------------------------------
const featuresA = await fetchHistoryFeatures(eth, WALLET, { nowMs: NOW_MS });
check("features A: provider + chains read", featuresA.available === true && featuresA.chainsRead.includes("ethereum"));
check("features A: 16 transfers seen", featuresA.transfersSeen === 16, `got=${featuresA.transfersSeen}`);
check(
  "features A: first funder is a hash, not the address",
  featuresA.firstFunderHash === hashIdentifier(FUNDER) &&
    featuresA.firstFunderHash !== null &&
    /^[0-9a-f]{12}$/.test(featuresA.firstFunderHash) &&
    !featuresA.firstFunderHash.includes("2222"),
  `got=${featuresA.firstFunderHash}`,
);
check("features A: last activity 1 day ago", featuresA.lastActivityDays === 1, `got=${featuresA.lastActivityDays}`);
check("features A: first activity 405 days ago", featuresA.firstActivityDaysAgo === 405, `got=${featuresA.firstActivityDaysAgo}`);
check("features A: dormant 370 days before the window", featuresA.dormantDaysBeforeWindow === 370, `got=${featuresA.dormantDaysBeforeWindow}`);
check("features A: 10 recent txs", featuresA.recentTxCount === 10, `got=${featuresA.recentTxCount}`);
check(
  "features A: bridge 13/16 via 1 known contract",
  featuresA.bridgeTotalTx === 16 && featuresA.bridgeTxCount === 13 && featuresA.bridgeContractsMatched === 1,
  `got=${featuresA.bridgeTxCount}/${featuresA.bridgeTotalTx}`,
);
check(
  "features A: gas baseline 10 gwei (6 txs), recent 40 gwei (10 txs)",
  featuresA.gasBaseline?.meanGwei === 10 &&
    featuresA.gasBaseline?.txCount === 6 &&
    featuresA.gasRecent?.meanGwei === 40 &&
    featuresA.gasRecent?.txCount === 10,
  `baseline=${featuresA.gasBaseline?.meanGwei}/${featuresA.gasBaseline?.txCount} recent=${featuresA.gasRecent?.meanGwei}/${featuresA.gasRecent?.txCount}`,
);

// Multi-chain orchestration: one provider, all 6 chains; the
// fixture only has data on ethereum + polygon, the rest read empty.
const bothFixture = makeFixtureFetch({
  chains: {
    ethereum: { from: A_FROM, to: A_TO, receipts: A_RECEIPTS },
    polygon: { from: B_TRANSFERS, to: [], receipts: B_RECEIPTS },
  },
  pageSize: 10,
});
const both = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: bothFixture.stub });
const featuresBoth = await fetchHistoryFeatures(both, WALLET, { nowMs: NOW_MS });
check(
  "multi-chain: 18 transfers across 6 chains read",
  featuresBoth.transfersSeen === 18 && featuresBoth.chainsRead.length === 6 && featuresBoth.chainsFailed.length === 0,
  `got=${featuresBoth.transfersSeen} chains=${featuresBoth.chainsRead.length}`,
);
check("multi-chain: last activity 1 day (ethereum recent)", featuresBoth.lastActivityDays === 1);
check(
  "multi-chain: first funder still the ethereum funder",
  featuresBoth.firstFunderHash === hashIdentifier(FUNDER),
);

// Bridge set: verified canonical contracts only.
check(
  "bridge set: Optimism L1StandardBridge recognised on ethereum",
  knownBridgeName("ethereum", BRIDGE_OP) === "Optimism L1StandardBridge",
);
check(
  "bridge set: case-insensitive match",
  knownBridgeName("ethereum", BRIDGE_OP.toUpperCase()) === "Optimism L1StandardBridge",
);
check("bridge set: ordinary address is not a bridge", knownBridgeName("ethereum", OTHER) === null);
check("bridge set: polygon has no entry (exits run via ethereum)", knownBridgeName("polygon", BRIDGE_OP) === null);

// --- 6. Experimental input from features ----------------------------------
const inputA = historyFeaturesToExperimentalInput(featuresA, { walletAgeDays: 400 });
const expA = computeExperimentalSignals(62.5, inputA);
const spikeA = expA.anomalies.flags.find((f) => f.id === "activity-spike-after-inactivity");
const gasA = expA.anomalies.flags.find((f) => f.id === "abrupt-gas-pattern-change");
const bridgeA = expA.anomalies.flags.find((f) => f.id === "bridge-only-withdrawal-usage");
check("exp A: activity spike raised (370d dormant, 10 recent)", spikeA?.raised === true && spikeA.dataKnown === true);
check("exp A: gas-pattern change raised (10 → 40 gwei, 4x)", gasA?.raised === true && gasA.dataKnown === true);
check("exp A: bridge-only usage raised (13/16 = 81%)", bridgeA?.raised === true && bridgeA.dataKnown === true);
check("exp A: no decay — last activity 1 day ago (inside grace)", expA.decayedScore.decayed === false);
check("exp A: derived features ride along (hashes only)", expA.history?.firstFunderHash === hashIdentifier(FUNDER));
check(
  "exp A: no raw address or tx hash in the derived features",
  !JSON.stringify(expA.history).includes(WALLET.slice(2)) &&
    !JSON.stringify(expA.history).includes(FUNDER.slice(2)) &&
    !JSON.stringify(expA.history).includes("0xaaa"),
);

// Scenario B: quiet wallet → decay applies, nothing raises.
const featuresB = await fetchHistoryFeatures(poly, WALLET, { nowMs: NOW_MS });
const expB = computeExperimentalSignals(
  62.5,
  historyFeaturesToExperimentalInput(featuresB, { scoreUpdatedAt: new Date(NOW_MS - 100 * DAY_MS) }),
);
check("exp B: last activity 59 days ago", featuresB.lastActivityDays === 59, `got=${featuresB.lastActivityDays}`);
check(
  "exp B: decay applied (factor 0.942, display only)",
  expB.decayedScore.decayed === true && expB.decayedScore.decayFactor === 0.942,
  `factor=${expB.decayedScore.decayFactor}`,
);
check("exp B: no anomaly raised", expB.anomalies.anyRaised === false);
check("exp B: revalidation due (100-day-old read)", expB.revalidation.needsRevalidation === true);

// Empty wallet: read succeeds, features empty, detectors abstain.
const emptyFixture = makeFixtureFetch({
  chains: { ethereum: { from: [], to: [], receipts: {} } },
  pageSize: 10,
});
const emptyProvider = createAlchemyHistoryProvider({ apiKey: FAKE_KEY, fetchImpl: emptyFixture.stub });
const featuresEmpty = await fetchHistoryFeatures(emptyProvider, WALLET, { nowMs: NOW_MS });
check(
  "empty wallet: available with 0 transfers (a read, not an outage)",
  featuresEmpty.available === true && featuresEmpty.transfersSeen === 0 && featuresEmpty.firstFunderHash === null,
);
const expEmpty = computeExperimentalSignals(62.5, historyFeaturesToExperimentalInput(featuresEmpty));
check(
  "empty wallet: detectors abstain, no decay",
  expEmpty.anomalies.flags.every((f) => f.dataKnown === false) && expEmpty.decayedScore.decayFactor === 1,
);

// One-sided gas data cannot show a change: gas input omitted.
const oneSided = deriveHistoryFeatures(
  WALLET,
  [rawTransfer("0xfff0000000000000000000000000000000000000000000000000000000000001", WALLET, OTHER, 5, 24000000)].map(
    (t) => ({
      hash: t.hash,
      from: t.from.toLowerCase(),
      to: t.to === null ? null : t.to.toLowerCase(),
      value: "0.5",
      timestampMs: Date.parse(t.metadata.blockTimestamp),
      blockNumber: 24000000,
      chainId: "ethereum",
      category: "external",
    }),
  ),
  [{ hash: "0xfff0000000000000000000000000000000000000000000000000000000000001", gasUsed: 21000, effectiveGasPriceGwei: 30, timestampMs: NOW_MS - 5 * DAY_MS }],
  NOW_MS,
);
const oneSidedInput = historyFeaturesToExperimentalInput(oneSided);
check(
  "one-sided gas: gasPattern omitted (no baseline to compare)",
  oneSidedInput.anomaly?.gasPattern === undefined,
);

// --- 7. Shadow wiring ------------------------------------------------------
const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const live = scoreFromSignals({
  ...empty,
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});
const STALE_READ = new Date(NOW_MS - 100 * DAY_MS);

// Capture the aggregate log line.
const seen: string[] = [];
const realInfo = console.info;
console.info = (...args: unknown[]) => {
  seen.push(args.map(String).join(" "));
};
const v2hist = await recordTrustShadow(null, live, {
  agePromise: Promise.resolve(400),
  experimental: true,
  scoreUpdatedAt: STALE_READ,
  historyAddress: WALLET,
  historyProvider: eth,
});
console.info = realInfo;
check("shadow: history-fed V2 returned with experimental signals", v2hist !== null && v2hist.experimental !== undefined);
check(
  "shadow: history features carried (first-funder hash only)",
  v2hist?.experimental?.history?.firstFunderHash === hashIdentifier(FUNDER),
);
check(
  "shadow: history-fed anomalies raised (spike + gas + bridge)",
  v2hist?.experimental?.anomalies.flags.every((f) => f.raised === true) === true,
  v2hist?.experimental?.anomalies.flags.map((f) => `${f.id}:${f.raised}`).join(", ") ?? "",
);
const shadowLines = seen.filter((l) => l.startsWith("[trust-shadow] experimental"));
check("shadow: exactly one aggregate log line", shadowLines.length === 1, `lines=${shadowLines.length}`);
const expectedLine =
  `[trust-shadow] experimental source=web anomaliesRaised=true anomalyScore=${v2hist?.experimental?.anomalies.anomalyScore} decayed=false decayFactor=1 revalidationDue=true cluster=null solanaLive=false solanaPoints=0`;
check(
  "shadow: log line format unchanged (pinned by test-shadow-experimental)",
  shadowLines[0] === expectedLine,
  shadowLines[0] ?? "",
);
check(
  "shadow: log line carries no address or tx hash",
  !/0x[a-fA-F0-9]{40}/.test(shadowLines[0] ?? "") && !/0xaaa/.test(shadowLines[0] ?? ""),
);

// V1 identical with and without history.
const v2plain = await recordTrustShadow(null, live, { agePromise: Promise.resolve(400) });
check(
  "shadow: V1 composite identical with and without history",
  v2hist !== null && v2plain !== null && v2hist.composite === v2plain.composite,
  `hist=${v2hist?.composite} plain=${v2plain?.composite}`,
);
check(
  "shadow: legacy score identical with and without history",
  v2hist !== null && v2plain !== null && v2hist.legacyScore === v2plain.legacyScore,
);
const pureOff = trustEngineFromWallet(live, { walletAgeDays: 400 });
const pureOn = trustEngineFromWallet(live, {
  walletAgeDays: 400,
  experimentalInput: historyFeaturesToExperimentalInput(featuresA, { walletAgeDays: 400 }),
});
check(
  "shadow (pure engine): dimensions unchanged by history-fed experimental input",
  pureOn.composite === pureOff.composite &&
    pureOn.reputation.score === pureOff.reputation.score &&
    pureOn.trust.score === pureOff.trust.score &&
    pureOn.sybilResistance.score === pureOff.sybilResistance.score,
);

// Failing provider degrades to "unknown" — never throws, never flags.
const failingProvider: HistoryProvider = {
  id: "alchemy",
  chainIds: ["ethereum"],
  available: () => true,
  unavailableReason: () => "test provider is up",
  getTransfers: async () => {
    throw new HistoryProviderError("alchemy", "simulated outage", "ethereum");
  },
  getReceiptSample: async () => [],
};
const v2fail = await recordTrustShadow(null, live, {
  agePromise: Promise.resolve(400),
  experimental: true,
  scoreUpdatedAt: STALE_READ,
  historyAddress: WALLET,
  historyProvider: failingProvider,
});
check(
  "shadow: failing provider degrades to unknown (no throw, no flag)",
  v2fail !== null &&
    v2fail.experimental !== undefined &&
    v2fail.experimental.anomalies.flags.every((f) => f.dataKnown === false && f.raised === false) &&
    v2fail.experimental.history === undefined,
);
check(
  "shadow: V1 identical after a failed history fetch",
  v2fail !== null && v2plain !== null && v2fail.composite === v2plain.composite,
);

// No key configured (default provider): no fetch attempted, abstain as today.
delete process.env.SPIRALID_ALCHEMY_API_KEY;
const realFetch = globalThis.fetch;
let fetchAttempted = false;
globalThis.fetch = (async () => {
  fetchAttempted = true;
  throw new Error("network must not be touched without a key");
}) as unknown as typeof fetch;
let v2nokey: Awaited<ReturnType<typeof recordTrustShadow>> = null;
try {
  v2nokey = await recordTrustShadow(null, live, {
    agePromise: Promise.resolve(400),
    experimental: true,
    scoreUpdatedAt: STALE_READ,
    historyAddress: WALLET,
  });
} finally {
  globalThis.fetch = realFetch;
}
check(
  "shadow: no key → no fetch attempted, abstain as today",
  fetchAttempted === false &&
    v2nokey !== null &&
    v2nokey.experimental !== undefined &&
    v2nokey.experimental.history === undefined &&
    v2nokey.experimental.anomalies.flags.every((f) => f.dataKnown === false),
);
check(
  "shadow: V1 identical without a key",
  v2nokey !== null && v2plain !== null && v2nokey.composite === v2plain.composite,
);

if (savedKey !== undefined) process.env.SPIRALID_ALCHEMY_API_KEY = savedKey;

console.log(`\n${passed}/${total} passed — history (Alchemy) provider`);
if (passed !== total) process.exitCode = 1;
