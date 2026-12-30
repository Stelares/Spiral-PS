/**
 * Mock-wallet tests for the /verify signing fallbacks.
 * Run: bun scripts/test-wallet-sign.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverMessageAddress, verifyTypedData } from "viem";
import { signInMessage, signInMessageTimes, signInTypedData } from "../lib/auth-message";
import { verifyWalletSignature } from "../lib/wallet-verify";
import {
  connectAccount,
  signWithFallbacks,
  type EthereumProvider,
} from "../lib/wallet-sign";

const account = privateKeyToAccount(generatePrivateKey());
const address = account.address;
const nonce = "test-nonce-123";
const issuedAt = new Date("2026-12-28T12:00:00.000Z");
const message = signInMessage(address.toLowerCase(), nonce, signInMessageTimes(issuedAt));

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

// --- P2-12 (2026-12-28): EIP-4361 message + EIP-712 chainId ---------
await check("EIP-4361 message shape (domain, URI, chain id, nonce, issued-at, expiry)", async () => {
  assert(message.includes("spiralid.com wants you to sign in with your Ethereum account:"), message);
  assert(message.includes(address.toLowerCase()), "address line");
  assert(message.includes("URI: https://spiralid.com"), "URI line");
  assert(message.includes("Version: 1"), "Version line");
  assert(message.includes("Chain ID: 1"), "Chain ID line");
  assert(message.includes(`Nonce: ${nonce}`), "Nonce line");
  assert(message.includes("Issued At: 2026-12-28T12:00:00.000Z"), "Issued At line");
  assert(message.includes("Expiration Time: 2026-12-28T12:10:00.000Z"), "Expiration Time line (+10 min)");
});

await check("EIP-712 domain carries chainId 1", async () => {
  const typed = signInTypedData(address.toLowerCase(), nonce);
  assert(typed.domain.chainId === 1, JSON.stringify(typed.domain));
  assert(typed.domain.name === "Spiral ID" && typed.domain.version === "1", JSON.stringify(typed.domain));
});

await check("verifyWalletSignature round-trips a personal_sign signature", async () => {
  const signature = await account.signMessage({ message });
  const valid = await verifyWalletSignature({
    address: address.toLowerCase(),
    signature,
    method: "personal",
    nonce,
    issuedAt,
  });
  assert(valid, "personal signature did not verify");
});

await check("verifyWalletSignature round-trips an EIP-712 signature", async () => {
  const typed = signInTypedData(address.toLowerCase(), nonce);
  const signature = await account.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  const valid = await verifyWalletSignature({
    address: address.toLowerCase(),
    signature,
    method: "typed",
    nonce,
    issuedAt,
  });
  assert(valid, "typed signature did not verify");
});

await check("signature over the legacy (pre-EIP-4361) message is rejected", async () => {
  const legacyMessage = [
    "spiralid.com wants you to sign in with your wallet.",
    "",
    "Prove you're human with Spiral ID. This signature does not move funds.",
    "",
    `Address: ${address.toLowerCase()}`,
    `Nonce: ${nonce}`,
  ].join("\n");
  const signature = await account.signMessage({ message: legacyMessage });
  const valid = await verifyWalletSignature({
    address: address.toLowerCase(),
    signature,
    method: "personal",
    nonce,
    issuedAt,
  });
  assert(!valid, "legacy message signature must not verify against the EIP-4361 text");
});

await check("signature over a different issued-at is rejected", async () => {
  const otherMessage = signInMessage(
    address.toLowerCase(),
    nonce,
    signInMessageTimes(new Date("2026-12-28T12:05:00.000Z")),
  );
  const signature = await account.signMessage({ message: otherMessage });
  const valid = await verifyWalletSignature({
    address: address.toLowerCase(),
    signature,
    method: "personal",
    nonce,
    issuedAt,
  });
  assert(!valid, "signature for another issued-at must not verify");
});

console.log(`\n${passed} mock-wallet tests passed`);
