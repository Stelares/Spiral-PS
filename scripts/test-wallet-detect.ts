/**
 * Wallet-detection dedupe tests (duplicate-MetaMask bug, 2026-12-18).
 *
 * Dev's screenshot showed "3 wallets detected" with two identical
 * "Verify with MetaMask" buttons: MetaMask announced itself via
 * EIP-6963 (rdns io.metamask) AND injected window.ethereum as a
 * *different* provider object, and the old code deduped by object
 * identity only. These tests reproduce that shape with mock providers
 * (distinct objects, same underlying wallet) and assert one button.
 *
 * Run: bun scripts/test-wallet-detect.ts
 */
import {
  dedupeWalletOptions,
  fallbackWalletName,
  type EthereumProvider,
} from "../lib/wallet-detect";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok - ${name}`);
  } catch (err) {
    console.error(`  FAIL - ${name}: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
function assert(cond: boolean, label: string) {
  if (!cond) throw new Error(label);
}

function mockProvider(flags: { isMetaMask?: boolean; isPhantom?: boolean } = {}): EthereumProvider {
  return {
    request: async () => {
      throw new Error("not used in dedupe tests");
    },
    ...flags,
  };
}

const names = (opts: { name: string }[]) => opts.map((o) => o.name);

check("EIP-6963 MetaMask + window.ethereum MetaMask (different objects) -> one button", () => {
  const announced = mockProvider({ isMetaMask: true });
  const injected = mockProvider({ isMetaMask: true });
  assert(announced !== injected, "mocks must be distinct objects");
  const out = dedupeWalletOptions([
    { name: "MetaMask", provider: announced, rdns: "io.metamask" },
    { name: fallbackWalletName(injected), provider: injected },
  ]);
  assert(out.length === 1, `expected 1 option, got ${out.length}`);
  assert(out[0].name === "MetaMask", `expected MetaMask, got ${out[0].name}`);
  assert(out[0].provider === announced, "EIP-6963 provider wins");
});

check("Dev's exact case: Phantom + MetaMask (6963) + window.ethereum MetaMask -> 2 buttons", () => {
  const out = dedupeWalletOptions([
    { name: "Phantom", provider: mockProvider({ isPhantom: true }), rdns: "app.phantom" },
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }) },
  ]);
  assert(out.length === 2, `expected 2 options, got ${out.length}`);
  assert(JSON.stringify(names(out)) === JSON.stringify(["Phantom", "MetaMask"]), `got ${JSON.stringify(names(out))}`);
});

check("same rdns announced twice (double announce) -> one button", () => {
  const out = dedupeWalletOptions([
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
  ]);
  assert(out.length === 1, `expected 1, got ${out.length}`);
});

check("rdns is case-insensitive (IO.MetaMask vs io.metamask) -> one button", () => {
  const out = dedupeWalletOptions([
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "IO.MetaMask" },
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
  ]);
  assert(out.length === 1, `expected 1, got ${out.length}`);
});

check("MetaMask mobile announce (io.metamask.mobile) + window.ethereum MetaMask -> one button", () => {
  const announced = mockProvider({ isMetaMask: true });
  const injected = mockProvider({ isMetaMask: true });
  assert(announced !== injected, "mocks must be distinct objects");
  const out = dedupeWalletOptions([
    { name: "MetaMask", provider: announced, rdns: "io.metamask.mobile" },
    { name: fallbackWalletName(injected), provider: injected },
  ]);
  assert(out.length === 1, `expected 1 option, got ${out.length}`);
  assert(out[0].name === "MetaMask", `expected MetaMask, got ${out[0].name}`);
  assert(out[0].provider === announced, "EIP-6963 provider wins");
});

check("announcements io.metamask + io.metamask.mobile -> one button", () => {
  const out = dedupeWalletOptions([
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask.mobile" },
  ]);
  assert(out.length === 1, `expected 1, got ${out.length}`);
});

check("rdns alias is case-insensitive (IO.MetaMask.Mobile) -> one button", () => {
  const out = dedupeWalletOptions([
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "IO.MetaMask.Mobile" },
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
  ]);
  assert(out.length === 1, `expected 1, got ${out.length}`);
});

check("two genuinely different wallets sharing a display name -> distinct labels", () => {
  const out = dedupeWalletOptions([
    { name: "Wallet", provider: mockProvider(), rdns: "com.example.one" },
    { name: "Wallet", provider: mockProvider(), rdns: "com.example.two" },
  ]);
  assert(out.length === 2, `expected 2, got ${out.length}`);
  assert(out[0].name === "Wallet" && out[1].name === "Wallet (2)", `got ${JSON.stringify(names(out))}`);
  assert(out[0].key !== out[1].key, "keys must be unique for React");
});

check("window.ethereum.providers array: MetaMask + Phantom -> 2 buttons", () => {
  const out = dedupeWalletOptions([
    { name: "Phantom", provider: mockProvider({ isPhantom: true }), rdns: "app.phantom" },
    { name: fallbackWalletName(mockProvider({ isMetaMask: true })), provider: mockProvider({ isMetaMask: true }) },
    { name: fallbackWalletName(mockProvider({ isPhantom: true })), provider: mockProvider({ isPhantom: true }) },
  ]);
  assert(out.length === 2, `expected 2, got ${out.length}`);
  assert(JSON.stringify(names(out)) === JSON.stringify(["Phantom", "MetaMask"]), `got ${JSON.stringify(names(out))}`);
});

check("single wallet -> one button; no wallets -> none", () => {
  const one = dedupeWalletOptions([
    { name: "MetaMask", provider: mockProvider({ isMetaMask: true }), rdns: "io.metamask" },
  ]);
  assert(one.length === 1 && one[0].name === "MetaMask", "single wallet");
  assert(dedupeWalletOptions([]).length === 0, "no wallets");
});

check("flagless unknown wallets stay separate with distinct labels", () => {
  const out = dedupeWalletOptions([
    { name: "Browser Wallet", provider: mockProvider() },
    { name: "Browser Wallet", provider: mockProvider() },
  ]);
  assert(out.length === 2, `expected 2, got ${out.length}`);
  assert(out[1].name === "Browser Wallet (2)", `got ${JSON.stringify(names(out))}`);
});

check("fallbackWalletName derives from flags", () => {
  assert(fallbackWalletName(mockProvider({ isMetaMask: true })) === "MetaMask", "metamask flag");
  assert(fallbackWalletName(mockProvider({ isPhantom: true })) === "Phantom", "phantom flag");
  assert(fallbackWalletName(mockProvider()) === "Browser Wallet", "no flag");
});

console.log(`\n${passed} wallet-detect tests passed`);
