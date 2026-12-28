/**
 * Score transparency helpers — weights match the live engine, explorer
 * URLs are well-formed, and improvement hints follow the real formula.
 * Run: bun scripts/test-score-transparency.ts
 */
import { EVM_ADAPTERS } from "../lib/score";
import {
  ACTIVE_TX_THRESHOLD,
  BALANCE_POINTS_CAP,
  BREADTH_POINTS,
  SCORE_NETWORK_WEIGHTS,
  activityPointsFor,
  explorerAddressUrl,
} from "../lib/score-weights";
import { improveHints } from "../lib/score-transparency";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

check("six live networks documented", SCORE_NETWORK_WEIGHTS.length === 6);
check("adapter count matches weights", EVM_ADAPTERS.length === SCORE_NETWORK_WEIGHTS.length);

for (const adapter of EVM_ADAPTERS) {
  const weight = SCORE_NETWORK_WEIGHTS.find((n) => n.id === adapter.id);
  check(`weight exists for ${adapter.id}`, Boolean(weight));
  check(`cap matches for ${adapter.id}`, weight?.cap === adapter.cap, `weight=${weight?.cap} adapter=${adapter.cap}`);
  check(`scale matches for ${adapter.id}`, weight?.scale === adapter.scale, `weight=${weight?.scale} adapter=${adapter.scale}`);
  check(`testnet flag matches for ${adapter.id}`, weight?.testnet === adapter.testnet);
}

check("active threshold is 3", ACTIVE_TX_THRESHOLD === 3);
check("breadth table ends at 14", BREADTH_POINTS[5] === 14);
check("balance cap is 6", BALANCE_POINTS_CAP === 6);

const ethPts = activityPointsFor(15, 55, 15);
check("ethereum scale point is ~63% of cap", ethPts > 34 && ethPts < 36, `pts=${ethPts}`);

const addr = "0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0";
check(
  "ethereum explorer url",
  explorerAddressUrl("ethereum", addr) === `https://etherscan.io/address/${addr}`,
);
check("invalid address yields null", explorerAddressUrl("ethereum", "not-an-address") === null);
check("unknown network yields null", explorerAddressUrl("solana", addr) === null);

const emptyHints = improveHints({
  scorePct: 0,
  breakdown: SCORE_NETWORK_WEIGHTS.map((n) => ({
    id: n.id,
    label: n.label,
    testnet: n.testnet,
    txCount: 0,
    hasBalance: false,
    points: 0,
    maxPoints: n.cap,
  })),
  activeNetworks: 0,
  complete: true,
});
check("empty wallet is told to use Ethereum", emptyHints.some((h) => h.id === "ethereum-activity"));
check("empty wallet is told to add a second mainnet", emptyHints.some((h) => h.id === "second-mainnet"));
check("empty wallet is told to hold a balance", emptyHints.some((h) => h.id === "hold-balance"));

const partialHints = improveHints({
  scorePct: 40,
  breakdown: [
    { id: "ethereum", label: "Ethereum", testnet: false, txCount: null, hasBalance: null, points: 0, maxPoints: 55 },
  ],
  complete: false,
});
check("partial read asks for a recheck", partialHints.some((h) => h.id === "recheck"));

console.log(`\n${passed}/${total} score-transparency checks passed`);
