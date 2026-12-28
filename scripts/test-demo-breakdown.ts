/**
 * Demo pass breakdown tests — the @demo pass shows a clearly-labelled
 * demo breakdown (DEMO_SCORE_BREAKDOWN in lib/pass.ts) instead of a
 * live wallet read. Pure checks only: the per-network points must sum
 * consistently with the demo score of 92/100, and the seal bar must
 * already be met (0 points remaining). No DB, no network, no wallet.
 *
 * Run: bun scripts/test-demo-breakdown.ts
 */
import { DEMO_PASS, DEMO_SCORE_BREAKDOWN } from "../lib/pass";
import { scoreToPct } from "../lib/score";
import { improvementItems, networkWhy } from "../lib/score-explain";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else {
    failed++;
    process.exitCode = 1;
  }
}

const d = DEMO_SCORE_BREAKDOWN;

check("demo pass score is 92", DEMO_PASS.score === 0.92 && scoreToPct(DEMO_PASS.score) === 92);
check("demo breakdown score matches demo pass", d.score === DEMO_PASS.score);
check("demo breakdown is verified", d.isVerified === true);

const activity = d.breakdown.reduce((sum, n) => sum + n.points, 0);
check(
  "demo breakdown sums to 92 (activity + breadth + balance)",
  activity + d.breadthPoints + d.balancePoints === 92,
  `activity=${activity} breadth=${d.breadthPoints} balance=${d.balancePoints}`,
);
check("demo total this read is 92", scoreToPct(d.score) === 92);
check(
  "demo points to the 50-point seal bar is 0",
  Math.max(0, 50 - scoreToPct(d.score)) === 0,
);
check(
  "every demo network point is within its cap",
  d.breakdown.every((n) => n.points >= 0 && n.points <= n.maxPoints),
);
check(
  "demo txCount is the sum of per-network counts",
  d.txCount === d.breakdown.reduce((sum, n) => sum + (n.txCount ?? 0), 0),
  `txCount=${d.txCount}`,
);
check("demo read is complete (6/6 networks)", d.complete && d.checkedNetworks === 6 && d.totalNetworks === 6);
check(
  "demo balance points match networks holding a balance (2 pts each, mainnets only)",
  d.balancePoints === d.breakdown.filter((n) => !n.testnet && n.hasBalance).length * 2,
  `balance=${d.balancePoints}`,
);

// Area 1 — the explain helper derives the public-pass guidance from
// this demo data: Optimism (1 tx) is below the active mark, the
// biggest headroom is Optimism's, breadth has 2 points left
// (12 of 14), and the balance bonus is already maxed (no item).
const demoWhy = Object.fromEntries(d.breakdown.map((n) => [n.id, networkWhy(n)]));
check(
  "demo why: optimism below active, ethereum diminishing",
  demoWhy.optimism === "below-active" && demoWhy.ethereum === "diminishing",
  JSON.stringify(demoWhy),
);
const demoItems = improvementItems({
  breakdown: d.breakdown,
  activeNetworks: d.activeNetworks,
  breadthPoints: d.breadthPoints,
  balancePoints: d.balancePoints,
});
check(
  "demo improve: 3 networks + breadth, no balance item",
  demoItems.length === 4 &&
    demoItems.filter((i) => i.kind === "network").length === 3 &&
    demoItems.filter((i) => i.kind === "breadth").length === 1 &&
    demoItems.filter((i) => i.kind === "balance").length === 0,
  demoItems.map((i) => i.kind).join(","),
);
const demoBreadth = demoItems.find((i) => i.kind === "breadth");
check(
  "demo improve: breadth has 2 points left (12 of 14)",
  demoBreadth !== undefined && demoBreadth.kind === "breadth" && demoBreadth.availablePoints === 2,
  `available=${demoBreadth?.kind === "breadth" ? demoBreadth.availablePoints : "?"}`,
);
const demoTop = demoItems.find((i) => i.kind === "network");
check(
  "demo improve: biggest headroom first (optimism, 17 pts)",
  demoTop !== undefined &&
    demoTop.kind === "network" &&
    demoTop.label === "Optimism" &&
    demoTop.headroom === 17,
  `top=${demoTop?.kind === "network" ? `${demoTop.label} ${demoTop.headroom}` : "?"}`,
);

console.log(`${passed} passed, ${failed} failed`);
