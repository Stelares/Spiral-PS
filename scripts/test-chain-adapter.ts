/**
 * Phase 4 chain-adapter tests (pure, synthetic).
 * No network, no DB. Proves the EVM adapters score identically to the
 * legacy path, the registry lists the 6 live EVM networks, and the
 * Solana skeleton is unavailable and contributes 0 points.
 * Run: bun scripts/test-chain-adapter.ts
 */
import {
  ChainAdapterUnavailableError,
  createAdapterRegistry,
  type RawSignal,
} from "../lib/chain-adapter";
import {
  EVM_ADAPTERS,
  chainAdapterRegistry,
  scoreFromAdapterSignals,
  scoreFromSignals,
} from "../lib/score";
import {
  SOLANA_NOT_LIVE_MESSAGE,
  solanaAdapter,
  solanaScoreContribution,
} from "../lib/adapters/solana";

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

// --- (a) registry lists the 6 live EVM networks ---
check(
  "registry lists 6 EVM networks",
  deepEqual(chainAdapterRegistry.ids(), [
    "ethereum",
    "polygon",
    "base",
    "arbitrum",
    "optimism",
    "polygon-amoy",
  ]),
  chainAdapterRegistry.ids().join(","),
);
check(
  "registry live() is all 6 EVM adapters",
  chainAdapterRegistry.live().length === 6,
);
check(
  "registry get/has resolve ethereum",
  chainAdapterRegistry.has("ethereum") &&
    chainAdapterRegistry.get("ethereum")?.label === "Ethereum",
);
check(
  "solana is NOT in the live registry",
  !chainAdapterRegistry.has("solana") &&
    chainAdapterRegistry.get("solana") === undefined,
);

// --- (b) adapter configs match the V1 EVM weights (caps/scales unchanged) ---
const expected: Record<string, { cap: number; scale: number; testnet: boolean }> = {
  ethereum: { cap: 55, scale: 15, testnet: false },
  polygon: { cap: 22, scale: 25, testnet: false },
  base: { cap: 22, scale: 25, testnet: false },
  arbitrum: { cap: 18, scale: 25, testnet: false },
  optimism: { cap: 18, scale: 25, testnet: false },
  "polygon-amoy": { cap: 5, scale: 25, testnet: true },
};
for (const adapter of EVM_ADAPTERS) {
  const e = expected[adapter.id];
  check(
    `evm adapter ${adapter.id} cap/scale/testnet unchanged`,
    adapter.family === "evm" &&
      adapter.live === true &&
      adapter.cap === e.cap &&
      adapter.scale === e.scale &&
      adapter.testnet === e.testnet &&
      typeof adapter.fetchSignal === "function",
    `cap=${adapter.cap} scale=${adapter.scale}`,
  );
}

// --- (c) adapter-driven scoring is identical to the legacy path ---
const empty: Record<string, RawSignal> = {};
for (const id of chainAdapterRegistry.ids()) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const withSignals = (patch: Record<string, Partial<RawSignal>>) => {
  const raw = structuredClone(empty);
  for (const [id, p] of Object.entries(patch)) Object.assign(raw[id], p);
  return raw;
};
const cases: Record<string, Record<string, Partial<RawSignal>>> = {
  "empty wallet": {},
  "amoy farming": { "polygon-amoy": { txCount: 1000, hasBalance: true } },
  "single L2 farmed": { base: { txCount: 500, hasBalance: true } },
  "ethereum history": { ethereum: { txCount: 60, hasBalance: true } },
  "multi-network breadth": {
    ethereum: { txCount: 5, hasBalance: true },
    polygon: { txCount: 20, hasBalance: true },
    base: { txCount: 20, hasBalance: true },
  },
  "diminishing returns": { ethereum: { txCount: 20 } },
  "unreachable networks": {
    ethereum: { txCount: null, hasBalance: null },
    base: { txCount: null, hasBalance: null },
    polygon: { txCount: 30, hasBalance: true },
  },
};
for (const [name, patch] of Object.entries(cases)) {
  const raw = withSignals(patch);
  const legacy = scoreFromSignals(raw);
  const viaAdapters = scoreFromAdapterSignals(EVM_ADAPTERS, raw);
  check(
    `adapter scoring identical to legacy path (${name})`,
    deepEqual(legacy, viaAdapters),
    `score=${legacy.score} verified=${legacy.isVerified}`,
  );
}

// A subset adapter list scores only its own networks.
const ethOnly = scoreFromAdapterSignals(
  [chainAdapterRegistry.get("ethereum")!],
  withSignals({ ethereum: { txCount: 60, hasBalance: true } }),
);
check(
  "subset adapter list scores only its networks",
  ethOnly.totalNetworks === 1 &&
    ethOnly.breakdown[0].id === "ethereum" &&
    ethOnly.score > 0,
  `score=${ethOnly.score}`,
);

// Signals for unknown ids are ignored by the adapter path.
const withUnknown = scoreFromAdapterSignals(EVM_ADAPTERS, {
  ...withSignals({ ethereum: { txCount: 60, hasBalance: true } }),
  "some-future-chain": { txCount: 9999, hasBalance: true },
});
check(
  "unknown chain id ignored by adapter scoring",
  withUnknown.score === scoreFromSignals(withSignals({ ethereum: { txCount: 60, hasBalance: true } })).score,
);

// A fresh registry built from the same adapters behaves the same.
const rebuilt = createAdapterRegistry(EVM_ADAPTERS);
check(
  "createAdapterRegistry round-trips the EVM adapters",
  deepEqual(rebuilt.ids(), chainAdapterRegistry.ids()) &&
    rebuilt.live().length === 6,
);

// --- (d) Solana skeleton: unavailable, 0 points, excluded from live scoring ---
check(
  "solana adapter identity",
  solanaAdapter.id === "solana" &&
    solanaAdapter.label === "Solana" &&
    solanaAdapter.family === "solana" &&
    solanaAdapter.testnet === false,
);
check(
  "solana adapter not live, cap/scale uncalibrated",
  solanaAdapter.live === false &&
    solanaAdapter.cap === null &&
    solanaAdapter.scale === null,
);
let solanaError: unknown = null;
try {
  await solanaAdapter.fetchSignal("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin");
} catch (err) {
  solanaError = err;
}
check(
  "solana fetchSignal throws ChainAdapterUnavailableError",
  solanaError instanceof ChainAdapterUnavailableError &&
    (solanaError as ChainAdapterUnavailableError).adapterId === "solana" &&
    (solanaError as Error).message === SOLANA_NOT_LIVE_MESSAGE &&
    /not live/i.test((solanaError as Error).message) &&
    /no live RPC scoring/i.test((solanaError as Error).message),
  solanaError instanceof Error ? solanaError.message : String(solanaError),
);
const stub = solanaAdapter.testStub?.("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin");
check(
  "solana testStub returns a synthetic signal (tests only)",
  stub !== undefined && stub.txCount === 42 && stub.hasBalance === true,
);
check(
  "solana contributes 0 points",
  solanaScoreContribution({ txCount: 100000, hasBalance: true }) === 0 &&
    (stub ? solanaScoreContribution(stub) === 0 : false),
);
// Even a huge Solana signal changes nothing in live scoring.
const withSolana = scoreFromSignals({
  ...withSignals({ ethereum: { txCount: 60, hasBalance: true } }),
  solana: { txCount: 100000, hasBalance: true },
});
const withoutSolana = scoreFromSignals(
  withSignals({ ethereum: { txCount: 60, hasBalance: true } }),
);
check(
  "solana signal ignored by live scoring",
  deepEqual(withSolana, withoutSolana),
  `score=${withSolana.score}`,
);
// Scoring over the Solana adapter alone yields zero everywhere.
const solanaOnly = scoreFromAdapterSignals(
  [solanaAdapter],
  { solana: { txCount: 100000, hasBalance: true } },
);
check(
  "solana-only adapter list scores 0 with 0 max points",
  solanaOnly.score === 0 &&
    solanaOnly.breakdown[0].points === 0 &&
    solanaOnly.breakdown[0].maxPoints === 0 &&
    solanaOnly.totalNetworks === 1,
);

console.log(`\n${passed}/${total} chain-adapter checks passed`);
