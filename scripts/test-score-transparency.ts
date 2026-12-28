/**
 * Score transparency helpers — explorer URLs and improvement items
 * derived from the live engine.
 * Run: bun scripts/test-score-transparency.ts
 */
import { EVM_ADAPTERS, scoreFromSignals, type RawSignal } from "../lib/score";
import {
  explorerAddressUrl,
  explorerLinksFor,
  improvementItems,
} from "../lib/score-explain";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

check("six live networks", EVM_ADAPTERS.length === 6);

const addr = "0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0";
check(
  "ethereum explorer url",
  explorerAddressUrl("ethereum", addr) === `https://etherscan.io/address/${addr}`,
);
check("invalid address yields null", explorerAddressUrl("ethereum", "not-an-address") === null);
check("unknown network yields null", explorerAddressUrl("solana", addr) === null);
check(
  "explorerLinksFor covers every adapter",
  Object.keys(explorerLinksFor(addr, EVM_ADAPTERS)).length === EVM_ADAPTERS.length,
);

const empty: Record<string, RawSignal> = {};
for (const adapter of EVM_ADAPTERS) empty[adapter.id] = { txCount: 0, hasBalance: false };
const scored = scoreFromSignals(empty);
const items = improvementItems({
  breakdown: scored.breakdown,
  activeNetworks: scored.activeNetworks,
  breadthPoints: scored.breadthPoints,
  balancePoints: scored.balancePoints,
});
check("empty wallet gets improvement items", items.length > 0);
check("empty wallet is told about breadth", items.some((item) => item.kind === "breadth"));
check("empty wallet is told about balance", items.some((item) => item.kind === "balance"));

console.log(`\n${passed}/${total} score-transparency checks passed`);
