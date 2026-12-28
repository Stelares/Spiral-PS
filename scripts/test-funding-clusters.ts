/**
 * Funding-cluster shadow batch tests (Area 2).
 * No network, no DB: the history provider is a stub that returns
 * synthetic transfers, and the sample is caller-supplied (the
 * v2_users read is skipped). The live provider + live sample path
 * is exercised only by scripts/run-funding-cluster-shadow.ts
 * against production Postgres.
 * Run: bun scripts/test-funding-clusters.ts
 */
import { hashIdentifier } from "../lib/sybil-cluster";
import { loadSybilConfig } from "../lib/sybil-config";
import {
  clusterWalletsFromHistory,
  runFundingClusterShadowSample,
} from "../lib/sybil-cluster-shadow";
import type {
  HistoryProvider,
  HistoryReceipt,
  HistoryTransfer,
} from "../lib/history-provider";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const wallet = (n: number) => `0x${String(n).padStart(40, "a")}`;
const funderA = "0x1111111111111111111111111111111111111111";
const funderB = "0x2222222222222222222222222222222222222222";
const funderAHash = hashIdentifier(funderA) ?? "";

/** Stub provider: the wallets in `funders` were first funded by
 *  the mapped address; every other wallet has an empty history
 *  (a successful read with no transfers). */
function stubProvider(
  funders: Map<string, string>,
  available = true,
): HistoryProvider {
  return {
    id: "stub",
    chainIds: ["ethereum"],
    available: () => available,
    unavailableReason: () => "stub provider unavailable",
    async getTransfers(address: string): Promise<HistoryTransfer[]> {
      const funder = funders.get(address.toLowerCase());
      if (!funder) return [];
      return [
        {
          hash: "0xabc",
          from: funder,
          to: address.toLowerCase(),
          value: "1",
          timestampMs: Date.now() - 86_400_000,
          blockNumber: 1,
          chainId: "ethereum",
          category: "external",
        },
      ];
    },
    async getReceiptSample(): Promise<HistoryReceipt[]> {
      return [];
    },
  };
}

// --- pure aggregation over derived features ---

const aggregated = clusterWalletsFromHistory([
  { walletId: wallet(1), firstFunderHash: funderAHash },
  { walletId: wallet(2), firstFunderHash: funderAHash },
  { walletId: wallet(3), firstFunderHash: funderAHash },
  { walletId: wallet(4), firstFunderHash: funderAHash },
  { walletId: wallet(5), firstFunderHash: hashIdentifier(funderB) },
  { walletId: wallet(6), firstFunderHash: hashIdentifier(funderB) },
  { walletId: wallet(7), firstFunderHash: null },
]);
check("aggregation finds the size-4 cluster", aggregated.clusters.length === 1);
check("aggregation cluster size is 4", aggregated.clusters[0]?.size === 4);
check("aggregation cluster key is the funder hash", aggregated.clusters[0]?.fundingSourceHash === funderAHash);
check("pair below min size not flagged", aggregated.clusters.every((c) => c.size >= 3));
check("wallet with no funder counted as unknown", aggregated.unknownFundingCount === 1);
check("flagged wallet count is 4", aggregated.flaggedWalletCount === 4);
check(
  "aggregation is deterministic",
  JSON.stringify(clusterWalletsFromHistory([
    { walletId: wallet(1), firstFunderHash: funderAHash },
    { walletId: wallet(2), firstFunderHash: funderAHash },
    { walletId: wallet(3), firstFunderHash: funderAHash },
  ])) ===
    JSON.stringify(clusterWalletsFromHistory([
      { walletId: wallet(1), firstFunderHash: funderAHash },
      { walletId: wallet(2), firstFunderHash: funderAHash },
      { walletId: wallet(3), firstFunderHash: funderAHash },
    ])),
);
check(
  "aggregation output has no raw funder address",
  !JSON.stringify(aggregated).includes(funderA.slice(2).toLowerCase()),
);

// --- shadow batch with a stub provider ---

const funders = new Map<string, string>([
  [wallet(11), funderA],
  [wallet(12), funderA],
  [wallet(13), funderA],
  [wallet(14), funderA],
  [wallet(15), funderB],
]);
const batch = await runFundingClusterShadowSample(null, {
  addresses: [wallet(11), wallet(12), wallet(13), wallet(14), wallet(15), wallet(16)],
  historyProvider: stubProvider(funders),
});
check("batch returns a result with a supplied sample", batch !== null);
check("batch sampled 6 wallets", batch?.sampled === 6, `sampled=${batch?.sampled}`);
check("batch read history for all 6", batch?.withHistory === 6, `withHistory=${batch?.withHistory}`);
check("batch found 5 wallets with a funder", batch?.withFunder === 5, `withFunder=${batch?.withFunder}`);
check(
  "batch report has the size-4 cluster",
  batch?.report.clusters.length === 1 && batch?.report.clusters[0]?.size === 4,
);
check(
  "batch cluster key is the funder hash",
  batch?.report.clusters[0]?.fundingSourceHash === funderAHash,
);
check(
  "batch cluster reason carries the caveat",
  (batch?.report.clusters[0]?.reason ?? "").includes("NOT proof of Sybil"),
);

// --- degradation paths: never throw, never flag on missing data ---

const noProvider = await runFundingClusterShadowSample(null, {
  addresses: [wallet(21), wallet(22), wallet(23)],
  historyProvider: stubProvider(new Map(), false),
});
check("unavailable provider still returns a result", noProvider !== null);
check("unavailable provider reads no history", noProvider?.withHistory === 0);
check("unavailable provider finds no clusters", noProvider?.report.clusters.length === 0);
check(
  "unavailable provider counts every wallet as unknown funding",
  noProvider?.report.unknownFundingCount === 3,
);

const noSample = await runFundingClusterShadowSample(null, {});
check("no sample and no DB returns null (nothing to cluster)", noSample === null);

const emptySample = await runFundingClusterShadowSample(null, {
  addresses: [],
  historyProvider: stubProvider(funders),
});
check("empty supplied sample returns null", emptySample === null);

const invalidOnly = await runFundingClusterShadowSample(null, {
  addresses: ["not-an-address", "0x123"],
  historyProvider: stubProvider(funders),
});
check("invalid addresses are filtered out, null result", invalidOnly === null);

// Shadow kill switch: SPIRALID_TRUST_SHADOW=0 disables the batch.
const prevShadow = process.env.SPIRALID_TRUST_SHADOW;
process.env.SPIRALID_TRUST_SHADOW = "0";
const shadowOff = await runFundingClusterShadowSample(null, {
  addresses: [wallet(31), wallet(32), wallet(33)],
  historyProvider: stubProvider(funders),
});
check("shadow off returns null (kill switch respected)", shadowOff === null);
if (prevShadow === undefined) delete process.env.SPIRALID_TRUST_SHADOW;
else process.env.SPIRALID_TRUST_SHADOW = prevShadow;

// Config override: raising the flag minimum hides the size-4 cluster.
const prevFlagMin = process.env.SPIRALID_SYBIL_CLUSTER_FLAG_MIN;
const prevMedium = process.env.SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN;
const prevHigh = process.env.SPIRALID_SYBIL_CLUSTER_HIGH_MIN;
process.env.SPIRALID_SYBIL_CLUSTER_FLAG_MIN = "5";
process.env.SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN = "7";
process.env.SPIRALID_SYBIL_CLUSTER_HIGH_MIN = "12";
const raised = clusterWalletsFromHistory([
  { walletId: wallet(1), firstFunderHash: funderAHash },
  { walletId: wallet(2), firstFunderHash: funderAHash },
  { walletId: wallet(3), firstFunderHash: funderAHash },
  { walletId: wallet(4), firstFunderHash: funderAHash },
]);
check("config override: size-4 cluster is below the raised flag min", raised.clusters.length === 0);
check("config override loader sees the raised flag min", loadSybilConfig().clusterFlagMin === 5);
if (prevFlagMin === undefined) delete process.env.SPIRALID_SYBIL_CLUSTER_FLAG_MIN;
else process.env.SPIRALID_SYBIL_CLUSTER_FLAG_MIN = prevFlagMin;
if (prevMedium === undefined) delete process.env.SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN;
else process.env.SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN = prevMedium;
if (prevHigh === undefined) delete process.env.SPIRALID_SYBIL_CLUSTER_HIGH_MIN;
else process.env.SPIRALID_SYBIL_CLUSTER_HIGH_MIN = prevHigh;

console.log(`\n${passed}/${total} funding-cluster checks passed`);
