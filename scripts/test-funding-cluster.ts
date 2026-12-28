/**
 * Funding-cluster signal + score adjustment tests (pure).
 * Run: bun scripts/test-funding-cluster.ts
 */
import {
  CLUSTER_ADJUSTMENT_HIGH,
  CLUSTER_ADJUSTMENT_MEDIUM,
  adjustmentForClusterSize,
  applyClusterAdjustment,
  clusterSignalFromPeers,
} from "../lib/funding-cluster";
import { hashIdentifier } from "../lib/sybil-cluster";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

check("size 2: no adjustment", adjustmentForClusterSize(2) === 0);
check("size 4: no adjustment (flag only)", adjustmentForClusterSize(4) === 0);
check("size 5: medium adjustment", adjustmentForClusterSize(5) === CLUSTER_ADJUSTMENT_MEDIUM);
check("size 10: high adjustment", adjustmentForClusterSize(10) === CLUSTER_ADJUSTMENT_HIGH);

const adj = applyClusterAdjustment(0.72, 10);
check("high cluster subtracts 8 points", adj.adjustmentPoints === 8 && adj.adjustedScore === 0.64);
const floor = applyClusterAdjustment(0.03, 10);
check("adjustment never goes below 0", floor.adjustedScore === 0);

const funder = "aabbccddeeff";
const wallet = (n: number) => `0x${String(n).padStart(40, "b")}`;

const pair = clusterSignalFromPeers(
  wallet(1),
  funder,
  [
    { walletId: wallet(1), firstFunder: funder },
    { walletId: wallet(2), firstFunder: funder },
  ],
  0.8,
);
check("pair is not flagged", pair.flagged === false && pair.adjustmentPoints === 0);

const low = clusterSignalFromPeers(
  wallet(1),
  funder,
  [1, 2, 3, 4].map((n) => ({ walletId: wallet(n), firstFunder: funder })),
  0.8,
);
check("size 4 is flagged low with no penalty", low.flagged === true && low.risk === "low" && low.adjustmentPoints === 0);

const medium = clusterSignalFromPeers(
  wallet(1),
  funder,
  [1, 2, 3, 4, 5].map((n) => ({ walletId: wallet(n), firstFunder: funder })),
  0.8,
);
check(
  "size 5 is medium and subtracts 4",
  medium.flagged && medium.risk === "medium" && medium.adjustmentPoints === 4 && medium.adjustedScore === 0.76,
);

const high = clusterSignalFromPeers(
  wallet(1),
  funder,
  Array.from({ length: 10 }, (_, i) => ({ walletId: wallet(i + 1), firstFunder: funder })),
  0.55,
);
check(
  "size 10 is high and subtracts 8",
  high.flagged && high.risk === "high" && high.adjustmentPoints === 8 && high.adjustedScore === 0.47,
);

const unknown = clusterSignalFromPeers(wallet(1), null, [], 0.9);
check("unknown funding abstains", unknown.known === false && unknown.adjustmentPoints === 0 && unknown.adjustedScore === 0.9);

const outsider = clusterSignalFromPeers(
  wallet(99),
  funder,
  [1, 2, 3, 4, 5].map((n) => ({ walletId: wallet(n), firstFunder: funder })),
  0.8,
);
check("wallet outside the cluster is not flagged", outsider.flagged === false);

const raw = JSON.stringify(medium);
check("signal never contains a raw wallet", !raw.includes(wallet(1).slice(2)));
check("member hash helper still 12 hex", /^[0-9a-f]{12}$/.test(hashIdentifier(wallet(1)) ?? ""));

console.log(`\n${passed}/${total} funding-cluster checks passed`);
