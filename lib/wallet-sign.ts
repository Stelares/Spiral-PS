import { signInTypedData } from "@/lib/auth-message";

export interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  isMetaMask?: boolean;
  isPhantom?: boolean;
}

export type SignMethod = "personal" | "typed";

export interface SignResult {
  signature: string;
  method: SignMethod;
  /** Which parameter format the wallet accepted (for diagnostics). */
  format: string;
}

export function toHex(text: string): string {
  return (
    "0x" +
    Array.from(new TextEncoder().encode(text), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("")
  );
}

export function errorCode(err: unknown): number | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "number" ? code : undefined;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  const message = (err as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : "";
}

/** User explicitly rejected in the wallet — never retry with another format. */
export function isUserRejection(err: unknown): boolean {
  return errorCode(err) === 4001;
}

/** Format/method problems where trying the next signature format can help. */
export function isFormatError(err: unknown): boolean {
  const code = errorCode(err);
  if (code === -32602 || code === -32603 || code === -32601 || code === 4200) return true;
  const msg = errorMessage(err).toLowerCase();
  return (
    msg.includes("invalid params") ||
    msg.includes("invalid parameter") ||
    msg.includes("unsupported") ||
    msg.includes("not supported") ||
    msg.includes("method not found")
  );
}

function isSignature(value: unknown): value is string {
  return typeof value === "string" && /^0x[a-fA-F0-9]{130}$/.test(value);
}

/**
 * Sign the sign-in message with whichever format the wallet accepts.
 *
 * Wallets disagree on personal_sign: MetaMask-style providers take
 * [hexMessage, address], others want the plain text, a few want the address
 * first, and some reject personal_sign entirely but accept EIP-712 typed
 * data. We try each in order, stopping immediately if the user rejects.
 * No network switch is ever requested: signing works on any chain.
 */
export async function signWithFallbacks(
  provider: EthereumProvider,
  message: string,
  address: string,
  nonce: string,
  request: <T>(promise: Promise<T>) => Promise<T> = (p) => p,
): Promise<SignResult> {
  const hex = toHex(message);
  const attempts: { format: string; method: SignMethod; call: () => Promise<unknown> }[] = [
    {
      format: "personal_sign [hex, address]",
      method: "personal",
      call: () => provider.request({ method: "personal_sign", params: [hex, address] }),
    },
    {
      format: "personal_sign [text, address]",
      method: "personal",
      call: () => provider.request({ method: "personal_sign", params: [message, address] }),
    },
    {
      format: "personal_sign [address, hex]",
      method: "personal",
      call: () => provider.request({ method: "personal_sign", params: [address, hex] }),
    },
    {
      format: "personal_sign [address, text]",
      method: "personal",
      call: () => provider.request({ method: "personal_sign", params: [address, message] }),
    },
    {
      format: "eth_signTypedData_v4",
      method: "typed",
      call: () =>
        provider.request({
          method: "eth_signTypedData_v4",
          params: [address, JSON.stringify(signInTypedData(address, nonce))],
        }),
    },
  ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const signature = await request(attempt.call());
      if (isSignature(signature)) {
        return { signature, method: attempt.method, format: attempt.format };
      }
      lastError = new Error(`Wallet returned an unexpected signature format (${attempt.format}).`);
    } catch (err) {
      if (isUserRejection(err)) throw err;
      lastError = err;
      if (!isFormatError(err)) throw err;
      // else: fall through to the next format
    }
  }
  throw lastError ?? new Error("Wallet could not sign the message.");
}

/**
 * Connect and return the account the site is actually permitted to use.
 * eth_requestAccounts can return an account that is not the wallet's active
 * one; signing for a non-active address is a common -32602 cause, so we
 * re-read eth_accounts and prefer its first entry.
 */
export async function connectAccount(
  provider: EthereumProvider,
  request: <T>(promise: Promise<T>) => Promise<T> = (p) => p,
): Promise<string> {
  let accounts: string[] = [];
  try {
    accounts = (await request(
      provider.request({ method: "eth_requestAccounts" }),
    )) as string[];
  } catch (err) {
    if (isUserRejection(err) || errorCode(err) === -32002) throw err;
    // Some providers throw on requestAccounts when already connected.
    accounts = ((await request(
      provider.request({ method: "eth_accounts" }),
    ).catch(() => [])) as string[]) ?? [];
    if (!accounts.length) throw err;
  }
  const permitted = ((await request(
    provider.request({ method: "eth_accounts" }),
  ).catch(() => [])) as string[]) ?? [];
  const address = permitted?.[0] ?? accounts?.[0];
  if (!address) {
    throw new Error(
      "No account is available to this site. Unlock your wallet, select an account, approve the connection, then tap Try Again.",
    );
  }
  return address;
}
