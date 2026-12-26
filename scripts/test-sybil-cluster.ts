/**
 * Phase 3 Sybil cluster detection tests (pure, synthetic).
 * No network, no DB. There is no live funding-source input today
 * (lib/score.ts reads nonce + balance only), so these are
 * synthetic-input tests of the pure detector only.
 * Run: bun scripts/test-sybil-cluster.ts
 */
import {
  clusterFlagForWallet,
  detectFundingClusters,
  hashIdentifier,
  SYBIL_CLUSTER_HIGH_SIZE,
  SYBIL_CLUSTER_MEDIUM_SIZE,
  SYBIL_CLUSTER_MIN_SIZE,
} from "../lib/sybil-cluster";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const funderA = "0x1111111111111111111111111111111111111111";
const funderB = "0x2222222222222222222222222222222222222222";
const wallet = (n: number) => `0x${String(n).padStart(40, "a")}`;

// --- basic clustering by first funder ---

const report = detectFundingClusters([
  { walletId: wallet(1), firstFunder: funderA },
  { walletId: wallet(2), firstFunder: funderA },
  { walletId: wallet(3), firstFunder: funderA },
  { walletId: wallet(4), firstFunder: funderA },
  { walletId: wallet(5), firstFunder: funderB },
  { walletId: wallet(6), firstFunder: funderB },
  { walletId: wallet(7) },
]);
check("one cluster of 4 found", report.clusters.length === 1, `clusters=${report.clusters.length}`);
check("cluster size is 4", report.clusters[0]?.size === 4);
check("cluster kind is first-funder", report.clusters[0]?.fundingSourceKind === "first-funder");
check("cluster risk low at size 4", report.clusters[0]?.risk === "low");
check("flagged wallet count is 4", report.flaggedWalletCount === 4);
check("total wallets counted", report.totalWallets === 7);
check("unknown funding counted", report.unknownFundingCount === 1);
check("pair below min size not flagged", report.clusters.every((c) => c.size >= SYBIL_CLUSTER_MIN_SIZE));

// --- no raw addresses anywhere in the output ---

const rawLeak = JSON.stringify(report);
check(
  "no raw funder address in output",
  !rawLeak.includes(funderA.slice(2).toLowerCase()) && !rawLeak.includes(funderA.toLowerCase()),
);
check(
  "no raw wallet address in output",
  ![1, 2, 3, 4, 5, 6, 7].some((n) => rawLeak.includes(wallet(n).slice(2).toLowerCase())),
);
check(
  "members are 12-hex hashes",
  report.clusters[0]?.membersHashed.every((m) => /^[0-9a-f]{12}$/.test(m)) === true,
);
check(
  "funding source is a 12-hex hash",
  /^[0-9a-f]{12}$/.test(report.clusters[0]?.fundingSourceHash ?? ""),
);
check(
  "funding source hash matches the funder hash",
  report.clusters[0]?.fundingSourceHash === hashIdentifier(funderA),
);
check(
  "member hash matches the wallet hash",
  report.clusters[0]?.membersHashed.includes(hashIdentifier(wallet(1)) ?? "") === true,
);

// --- risk labels by size ---

const medium = detectFundingClusters(
  Array.from({ length: SYBIL_CLUSTER_MEDIUM_SIZE }, (_, i) => ({
    walletId: wallet(100 + i),
    firstFunder: funderA,
  })),
);
check("size 5 cluster is medium risk", medium.clusters[0]?.risk === "medium", `risk=${medium.clusters[0]?.risk}`);

const high = detectFundingClusters(
  Array.from({ length: SYBIL_CLUSTER_HIGH_SIZE }, (_, i) => ({
    walletId: wallet(200 + i),
    firstFunder: funderA,
  })),
);
check("size 10 cluster is high risk", high.clusters[0]?.risk === "high", `risk=${high.clusters[0]?.risk}`);

// --- funding tx hash as the alternate identifier ---

const txReport = detectFundingClusters([
  { walletId: wallet(11), fundingTxHash: "0xabc123" },
  { walletId: wallet(12), fundingTxHash: "0xabc123" },
  { walletId: wallet(13), fundingTxHash: "0xabc123" },
  { walletId: wallet(14), fundingTxHash: "0xdef456" },
]);
check("funding-tx cluster found", txReport.clusters.length === 1 && txReport.clusters[0]?.size === 3);
check("funding-tx cluster kind named", txReport.clusters[0]?.fundingSourceKind === "funding-tx");

// First funder wins when both identifiers are present.
const bothReport = detectFundingClusters([
  { walletId: wallet(21), firstFunder: funderA, fundingTxHash: "0xabc123" },
  { walletId: wallet(22), firstFunder: funderA, fundingTxHash: "0xabc123" },
  { walletId: wallet(23), firstFunder: funderA, fundingTxHash: "0xabc123" },
]);
check(
  "first funder takes precedence over funding tx",
  bothReport.clusters.length === 1 && bothReport.clusters[0]?.fundingSourceKind === "first-funder",
);

// --- edge cases ---

const emptyReport = detectFundingClusters([]);
check("empty input: no clusters", emptyReport.clusters.length === 0 && emptyReport.flaggedWalletCount === 0);

const allUnknown = detectFundingClusters([{ walletId: wallet(31) }, { walletId: wallet(32) }]);
check("no funding sources: nothing clusters", allUnknown.clusters.length === 0 && allUnknown.unknownFundingCount === 2);

const pairsOnly = detectFundingClusters([
  { walletId: wallet(41), firstFunder: funderA },
  { walletId: wallet(42), firstFunder: funderA },
]);
check("a pair is ordinary, not flagged", pairsOnly.clusters.length === 0);

// Case-insensitive funder matching: same address, different case, still one cluster.
const caseReport = detectFundingClusters([
  { walletId: wallet(51), firstFunder: funderA.toUpperCase() },
  { walletId: wallet(52), firstFunder: funderA.toLowerCase() },
  { walletId: wallet(53), firstFunder: `  ${funderA}  ` },
]);
check("funder matching is case/whitespace-insensitive", caseReport.clusters.length === 1 && caseReport.clusters[0]?.size === 3);

// minClusterSize option.
const customMin = detectFundingClusters(
  [
    { walletId: wallet(61), firstFunder: funderA },
    { walletId: wallet(62), firstFunder: funderA },
  ],
  { minClusterSize: 2 },
);
check("minClusterSize option honoured", customMin.clusters.length === 1 && customMin.clusters[0]?.size === 2);

// Clusters sorted largest first.
const sorted = detectFundingClusters([
  { walletId: wallet(71), firstFunder: funderA },
  { walletId: wallet(72), firstFunder: funderA },
  { walletId: wallet(73), firstFunder: funderA },
  { walletId: wallet(74), firstFunder: funderB },
  { walletId: wallet(75), firstFunder: funderB },
  { walletId: wallet(76), firstFunder: funderB },
  { walletId: wallet(77), firstFunder: funderB },
  { walletId: wallet(78), firstFunder: funderB },
]);
check(
  "clusters sorted largest first",
  sorted.clusters.length === 2 && sorted.clusters[0]?.size === 5 && sorted.clusters[1]?.size === 3,
);

// Determinism: same inputs, same report.
const again = detectFundingClusters([
  { walletId: wallet(1), firstFunder: funderA },
  { walletId: wallet(2), firstFunder: funderA },
  { walletId: wallet(3), firstFunder: funderA },
  { walletId: wallet(4), firstFunder: funderA },
]);
check("detector is deterministic", JSON.stringify(again) === JSON.stringify(detectFundingClusters([
  { walletId: wallet(1), firstFunder: funderA },
  { walletId: wallet(2), firstFunder: funderA },
  { walletId: wallet(3), firstFunder: funderA },
  { walletId: wallet(4), firstFunder: funderA },
])));

// --- per-wallet flag lookup ---

const flagged = clusterFlagForWallet(report, wallet(2));
check("member wallet gets its cluster", flagged !== null && flagged.size === 4);
check("non-member wallet gets null", clusterFlagForWallet(report, wallet(5)) === null);
check("unknown wallet gets null", clusterFlagForWallet(report, wallet(999)) === null);
check("flag reason names the caveat", (flagged?.reason ?? "").includes("NOT proof of Sybil"));

// hashIdentifier edge cases.
check("hashIdentifier null in, null out", hashIdentifier(null) === null);
check("hashIdentifier blank in, null out", hashIdentifier("   ") === null);
check("hashIdentifier is 12 hex", /^[0-9a-f]{12}$/.test(hashIdentifier(funderA) ?? ""));

console.log(`\n${passed}/${total} sybil-cluster checks passed`);
