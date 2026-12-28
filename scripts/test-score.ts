/**
 * Humanity score engine tests.
 * Unit: pure formula + RPC-failure injection (no network).
 * Live: a fresh throwaway wallet must score low; a long-lived public
 * address must clear the seal.
 * Addresses are never printed. Run: bun scripts/test-score.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { humanityScore, scoreFromSignals, type RawSignal } from "../lib/score";

let passed = 0;
function check(name: string, cond: boolean, extra = "") {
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

// Empty wallet stays at zero.
check("empty wallet scores 0", withSignals({}).score === 0);

// Testnet farming no longer earns the seal: 1,000 Amoy txs cap at 5 points.
const farmed = withSignals({ "polygon-amoy": { txCount: 1000, hasBalance: true } });
check("amoy farming capped low", farmed.score <= 0.05 && !farmed.isVerified, `score=${farmed.score}`);

// One cheap L2 farmed hard still cannot reach the seal alone.
const oneL2 = withSignals({ base: { txCount: 500, hasBalance: true } });
check("single L2 farming below seal", !oneL2.isVerified, `score=${oneL2.score}`);

// Real Ethereum history reaches the seal on its own.
const ethHistory = withSignals({ ethereum: { txCount: 60, hasBalance: true } });
check("ethereum history earns seal", ethHistory.isVerified, `score=${ethHistory.score}`);

// Modest activity across several mainnets earns the seal (breadth bonus).
const breadth = withSignals({
  ethereum: { txCount: 5, hasBalance: true },
  polygon: { txCount: 20, hasBalance: true },
  base: { txCount: 20, hasBalance: true },
});
check("multi-network activity earns seal", breadth.isVerified, `score=${breadth.score}`);

// Diminishing returns: doubling txs less than doubles points.
const few = withSignals({ ethereum: { txCount: 10 } }).breakdown[0].points;
const many = withSignals({ ethereum: { txCount: 20 } }).breakdown[0].points;
check("diminishing returns", many > few && many < few * 2, `${few} -> ${many}`);

// RPC failures: some networks down = partial, others still count.
const partial = await humanityScore("0x0000000000000000000000000000000000000001", async (id) => {
  if (id === "ethereum" || id === "base") throw new Error("rpc down");
  return { txCount: 30, hasBalance: true };
});
check(
  "partial RPC failure still scores",
  !partial.complete && partial.checkedNetworks === 4 && partial.score > 0,
  `checked=${partial.checkedNetworks}/${partial.totalNetworks} score=${partial.score}`,
);

// Area 1 — failure reasons: a network that could not be read carries
// its reason code ("unreachable" here), a network that answered
// carries no error. The score itself is unchanged by the reason.
check(
  "failed networks carry an error reason, read ones carry none",
  partial.breakdown
    .filter((n) => n.txCount === null)
    .every((n) => n.error === "unreachable") &&
    partial.breakdown
      .filter((n) => n.txCount !== null)
      .every((n) => n.error === null),
  `errors=${partial.breakdown.map((n) => `${n.id}:${n.error ?? "-"}`).join(",")}`,
);

// A read that times out classifies as "timeout", not "unreachable".
const timedOut = await humanityScore("0x0000000000000000000000000000000000000001", async () => {
  const err = new Error("request timed out");
  err.name = "TimeoutError";
  throw err;
});
check(
  "timeout reads classify as timeout",
  timedOut.checkedNetworks === 0 &&
    timedOut.breakdown.every((n) => n.txCount === null && n.error === "timeout"),
  `errors=${timedOut.breakdown.map((n) => n.error).join(",")}`,
);

// Explain mirrors (lib/score-explain.ts): the constants the UI
// explains with must match the formula. Full activity on all five
// mainnets with a balance maxes both bonuses.
const full = withSignals({
  ethereum: { txCount: 100, hasBalance: true },
  polygon: { txCount: 100, hasBalance: true },
  base: { txCount: 100, hasBalance: true },
  arbitrum: { txCount: 100, hasBalance: true },
  optimism: { txCount: 100, hasBalance: true },
});
check(
  "explain mirrors: breadth max 14, balance max 6, 5 active",
  full.breadthPoints === 14 && full.balancePoints === 6 && full.activeNetworks === 5,
  `breadth=${full.breadthPoints} balance=${full.balancePoints} active=${full.activeNetworks}`,
);
const twoActive = withSignals({
  ethereum: { txCount: 5, hasBalance: true },
  polygon: { txCount: 5, hasBalance: true },
});
check(
  "explain mirrors: 2 active mainnets pay 5 breadth points",
  twoActive.breadthPoints === 5 && twoActive.activeNetworks === 2,
  `breadth=${twoActive.breadthPoints}`,
);

// RPC failures: everything down = nothing checked (callers keep stored score).
const outage = await humanityScore("0x0000000000000000000000000000000000000001", async () => {
  throw new Error("rpc down");
});
check("total RPC outage checks nothing", outage.checkedNetworks === 0 && outage.txCount === null);

// Live: fresh wallet scores low across real networks.
const fresh = privateKeyToAccount(generatePrivateKey()).address;
const freshResult = await humanityScore(fresh);
check(
  "live fresh wallet below seal",
  freshResult.checkedNetworks >= 4 && !freshResult.isVerified && freshResult.score < 0.1,
  `checked=${freshResult.checkedNetworks}/${freshResult.totalNetworks} score=${freshResult.score}`,
);

// Live: a long-lived public address clears the seal (read-only check).
const known = await humanityScore("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
check(
  "live known-history wallet earns seal",
  known.checkedNetworks >= 4 && known.isVerified,
  `checked=${known.checkedNetworks}/${known.totalNetworks} score=${known.score} active=${known.activeNetworks}`,
);

console.log(`\n${passed} score checks passed`);
