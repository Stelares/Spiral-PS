/**
 * Mock-wallet tests for the /verify signing fallbacks.
 * Run: bun scripts/test-wallet-sign.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverMessageAddress, verifyTypedData } from "viem";
import { signInMessage, signInTypedData } from "../lib/auth-message";
import {
  connectAccount,
  signWithFallbacks,
  type EthereumProvider,
} from "../lib/wallet-sign";

const account = privateKeyToAccount(generatePrivateKey());
const address = account.address;
const nonce = "test-nonce-123";
const message = signInMessage(address.toLowerCase(), nonce);

function rpcError(code: number, message: string) {
  return Object.assign(new Error(message), { code });
}

function hexToText(hex: string): string {
  const bytes = hex.slice(2).match(/.{2}/g)!.map((b) => parseInt(b, 16));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Signs like a real wallet would for the params it accepts. */
async function signParams(params: unknown[]): Promise<string> {
  const [a, b] = params as string[];
  const msg = a.toLowerCase() === address.toLowerCase() ? b : a;
  const text = msg.startsWith("0x") ? hexToText(msg) : msg;
  return account.signMessage({ message: text });
}

const base = {
  eth_requestAccounts: async () => [address],
  eth_accounts: async () => [address],
};

function mockWallet(
  handlers: Record<string, (params: unknown[]) => Promise<unknown>>,
): EthereumProvider {
  return {
    request: async ({ method, params = [] }) => {
      const handler = handlers[method] ?? base[method as keyof typeof base];
      if (!handler) throw rpcError(-32601, `method not found: ${method}`);
      return handler(params);
    },
  };
}

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    console.error(`FAIL - ${name}:`, err);
    process.exitCode = 1;
  }
}

function assert(cond: boolean, label: string) {
  if (!cond) throw new Error(label);
}

await check("MetaMask-like: personal_sign [hex, address]", async () => {
  const wallet = mockWallet({
    personal_sign: async (params) => {
      const [msg, addr] = params as string[];
      if (!msg.startsWith("0x") || addr !== address) throw rpcError(-32602, "invalid params");
      return signParams(params);
    },
  });
  const r = await signWithFallbacks(wallet, message, address, nonce);
  assert(r.format.includes("hex, address"), r.format);
  const recovered = await recoverMessageAddress({ message, signature: r.signature as `0x${string}` });
  assert(recovered === address, "recovered mismatch");
});

await check("Phantom-like: rejects hex, accepts plain text", async () => {
  const wallet = mockWallet({
    personal_sign: async (params) => {
      const [msg] = params as string[];
      if (msg.startsWith("0x")) throw rpcError(-32602, "invalid params: message must be utf8");
      return signParams(params);
    },
  });
  const r = await signWithFallbacks(wallet, message, address, nonce);
  assert(r.format.includes("text, address"), r.format);
});

await check("Address-first wallet", async () => {
  const wallet = mockWallet({
    personal_sign: async (params) => {
      const [first] = params as string[];
      if (first.toLowerCase() !== address.toLowerCase()) throw rpcError(-32603, "internal error");
      return signParams(params);
    },
  });
  const r = await signWithFallbacks(wallet, message, address, nonce);
  assert(r.format.includes("address,"), r.format);
});

await check("personal_sign unsupported -> EIP-712 typed data", async () => {
  const wallet = mockWallet({
    personal_sign: async () => {
      throw rpcError(4200, "unsupported method");
    },
    eth_signTypedData_v4: async (params) => {
      const [addr, json] = params as string[];
      assert(addr === address, "typed address");
      const data = JSON.parse(json);
      return account.signTypedData({
        domain: data.domain,
        types: data.types,
        primaryType: data.primaryType,
        message: data.message,
      });
    },
  });
  const r = await signWithFallbacks(wallet, message, address, nonce);
  assert(r.method === "typed", r.method);
  const valid = await verifyTypedData({
    address,
    ...signInTypedData(address.toLowerCase(), nonce),
    signature: r.signature as `0x${string}`,
  });
  assert(valid, "typed signature invalid");
});

await check("Wallet on another network: no chain switch requested", async () => {
  const methods: string[] = [];
  const wallet: EthereumProvider = {
    request: async ({ method, params = [] }) => {
      methods.push(method);
      if (method === "eth_chainId") return "0x1"; // Ethereum mainnet
      if (method === "personal_sign") return signParams(params);
      return base[method as keyof typeof base]?.();
    },
  };
  await connectAccount(wallet);
  await signWithFallbacks(wallet, message, address, nonce);
  assert(!methods.some((m) => m.includes("switchEthereumChain") || m.includes("addEthereumChain")), methods.join(","));
});

await check("User rejection stops immediately (no fallback spam)", async () => {
  let calls = 0;
  const wallet = mockWallet({
    personal_sign: async () => {
      calls++;
      throw rpcError(4001, "user rejected");
    },
  });
  let threw = false;
  try {
    await signWithFallbacks(wallet, message, address, nonce);
  } catch (err) {
    threw = (err as { code?: number }).code === 4001;
  }
  assert(threw && calls === 1, `calls=${calls}`);
});

await check("Connect prefers permitted account (eth_accounts)", async () => {
  const other = privateKeyToAccount(generatePrivateKey()).address;
  const wallet = mockWallet({
    eth_requestAccounts: async () => [other],
    eth_accounts: async () => [address],
  });
  assert((await connectAccount(wallet)) === address, "permitted account");
});

await check("Connect survives requestAccounts throwing when already connected", async () => {
  const wallet = mockWallet({
    eth_requestAccounts: async () => {
      throw rpcError(-32603, "internal error");
    },
    eth_accounts: async () => [address],
  });
  assert((await connectAccount(wallet)) === address, "fallback account");
});

console.log(`\n${passed} mock-wallet tests passed`);
