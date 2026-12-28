/**
 * Score transparency — verifiable on-chain evidence (Area 1).
 * The explorer links in lib/score-explain.ts must cover exactly the
 * live score networks (lib/score.ts adapters), be well-formed, and
 * refuse malformed addresses; the improvement guidance must follow
 * the real formula (derived from an actual breakdown, never
 * invented). Pure checks only, except the adapter-id mirror which
 * reads the live adapter list. No DB, no network.
 *
 * Replaces the branch version, which tested the deleted
 * lib/score-weights.ts / lib/score-transparency.ts pair:
 * - the caps/scales weights table is gone (nothing renders it —
 *   components/ScoreTransparency.tsx was deleted on the branch),
 *   so the weights-mirror checks go with it. The formula constants
 *   the UI does explain are pinned by scripts/test-score.ts
 *   ("explain mirrors").
 * - improveHints is gone (its human-check/wallet-age branch was
 *   identical on both sides, so "seal-met" could never fire, and
 *   its hint ids had no i18n copy — nothing ever rendered them).
 *   Guidance is checked here through improvementItems instead.
 *
 * Run: bun scripts/test-score-transparency.ts
 */
import { EVM_ADAPTERS } from "../lib/score";
import {
  EXPLORER_ADDRESS_BASES,
  explorerAddressUrl,
  explorerLinksFor,
  improvementItems,
  networkWhy,
  type ExplainSignal,
} from "../lib/score-explain";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const adapterIds = EVM_ADAPTERS.map((a) => a.id);
check("six live networks", adapterIds.length === 6);
check(
  "explorer bases cover exactly the live adapters",
  Object.keys(EXPLORER_ADDRESS_BASES).length === adapterIds.length &&
    adapterIds.every((id) => typeof EXPLORER_ADDRESS_BASES[id] === "string"),
  `bases=${Object.keys(EXPLORER_ADDRESS_BASES).join(",")}`,
);

const addr = "0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0";
check(
  "ethereum explorer url",
  explorerAddressUrl("ethereum", addr) === `https://etherscan.io/address/${addr}`,
);
check(
  "amoy explorer url",
  explorerAddressUrl("polygon-amoy", addr) === `https://amoy.polygonscan.com/address/${addr}`,
);
check("invalid address yields null", explorerAddressUrl("ethereum", "not-an-address") === null);
check("unknown network yields null", explorerAddressUrl("solana", addr) === null);
check(
  "surrounding whitespace is trimmed",
  explorerAddressUrl("base", `  ${addr} `) === `https://basescan.org/address/${addr}`,
);

const links = explorerLinksFor(
  addr,
  adapterIds.map((id) => ({ id })),
);
check(
  "explorer links cover every live network",
  adapterIds.every((id) => links[id]?.startsWith("https://") && links[id]?.endsWith(addr)),
  `links=${Object.keys(links).join(",")}`,
);
check("null address yields no links", Object.keys(explorerLinksFor(null, [{ id: "ethereum" }])).length === 0);
check(
  "unknown network id is skipped, not linked",
  !("solana" in explorerLinksFor(addr, [{ id: "ethereum" }, { id: "solana" }])),
);

// Guidance follows the real formula: an empty wallet gets network
// headroom items (top 3), a breadth item and a balance item — the
// same derivation the dashboard and the public pass render.
const emptyBreakdown: ExplainSignal[] = adapterIds.map((id) => ({
  id,
  label: id,
  testnet: id === "polygon-amoy",
  txCount: 0,
  hasBalance: false,
  points: 0,
  maxPoints: id === "ethereum" ? 55 : id === "polygon-amoy" ? 5 : id === "polygon" || id === "base" ? 22 : 18,
}));
const emptyItems = improvementItems({
  breakdown: emptyBreakdown,
  activeNetworks: 0,
  breadthPoints: 0,
  balancePoints: 0,
});
check(
  "empty wallet: 3 network items + breadth + balance",
  emptyItems.length === 5 &&
    emptyItems.filter((i) => i.kind === "network").length === 3 &&
    emptyItems.some((i) => i.kind === "breadth") &&
    emptyItems.some((i) => i.kind === "balance"),
  emptyItems.map((i) => i.kind).join(","),
);
const top = emptyItems.find((i) => i.kind === "network");
check(
  "empty wallet: biggest headroom first (ethereum, 55 pts)",
  top !== undefined && top.kind === "network" && top.label === "ethereum" && top.headroom === 55,
  `top=${top?.kind === "network" ? `${top.label} ${top.headroom}` : "?"}`,
);

// A network that could not be read explains itself as unavailable
// (failure reason), never as zero activity.
check(
  "unreadable network explains as unavailable",
  networkWhy({
    id: "ethereum",
    label: "Ethereum",
    testnet: false,
    txCount: null,
    hasBalance: null,
    points: 0,
    maxPoints: 55,
    error: "timeout",
  }) === "unavailable",
);

console.log(`\n${passed}/${total} score-transparency checks passed`);
