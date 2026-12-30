import { recoverMessageAddress, verifyTypedData } from "viem";
import { signInMessage, signInMessageTimes, signInTypedData } from "./auth-message";
import { humanityScore, type HumanityResult } from "./score";
import { startWalletAgeLookup } from "./trust-shadow";

/**
 * Wallet signature verification + score/age read (DUP-A1).
 *
 * POST /api/auth/verify and POST /api/auth/link/wallet used to
 * repeat this act (sign → prove → score) with their own copies:
 * the same zod address check, the same v 0/1 → 27/28
 * normalization, the same recover-then-EIP-712 fallback, and the
 * same score + wallet-age read with a 2 s race. The copies had
 * already diverged (nonce source, shadow recording, RPC-outage
 * handling), so the shared part lives here and the differences
 * stay in the routes:
 * - verify: nonce from lib/sign-in-nonce.ts + Trust V2 shadow; keeps
 *   the stored score on a partial read.
 * - link/wallet: identity nonce (issue/consumeIdentityNonce), no
 *   shadow, 503 when no score network answers.
 */

export type WalletSignatureMethod = "personal" | "typed";

/**
 * Verifies a wallet signature over the sign-in nonce message.
 * Accepts personal_sign or EIP-712 typed data, with or without
 * the 0x prefix, and v as 27/28 or 0/1. Returns false (never
 * throws) when the signature does not recover to `address`.
 * `address` must already be normalized (lowercase); callers get
 * it from the shared `addressSchema` (lib/address.ts).
 */
export async function verifyWalletSignature(input: {
  address: string;
  signature: string;
  method?: WalletSignatureMethod;
  nonce: string;
  /**
   * Nonce creation time (stored). The EIP-4361 message is rebuilt
   * from it so the signed text matches exactly — the issued-at and
   * expiration in the message are the stored creation time + TTL,
   * never wall-clock "now" (that would differ between issue and
   * verify and break every signature). P2-12 (2026-12-28).
   */
  issuedAt: Date;
}): Promise<boolean> {
  let signature = (
    input.signature.startsWith("0x") ? input.signature : `0x${input.signature}`
  ) as `0x${string}`;
  const v = parseInt(signature.slice(-2), 16);
  if (v === 0 || v === 1) {
    signature = `${signature.slice(0, -2)}${(v + 27).toString(16).padStart(2, "0")}` as `0x${string}`;
  }
  const message = signInMessage(input.address, input.nonce, signInMessageTimes(input.issuedAt));
  let valid = false;
  if (input.method !== "typed") {
    const recovered = await recoverMessageAddress({ message, signature }).catch(() => null);
    valid = recovered?.toLowerCase() === input.address;
  }
  if (!valid) {
    valid = await verifyTypedData({
      address: input.address as `0x${string}`,
      ...signInTypedData(input.address, input.nonce),
      signature,
    }).catch(() => false);
  }
  return valid;
}

export interface ScoredWallet {
  /** Live multi-network score read. */
  live: HumanityResult;
  /** The wallet-age lookup, started in parallel with the score
   *  read — pass it to recordTrustShadow so the shadow row can
   *  use the same lookup instead of starting another one. */
  agePromise: Promise<number | null>;
  /**
   * Wait at most 2 s more for the wallet-age lookup (unknown age
   * caps, never fraud, so a slow lookup just records no age
   * instead of blocking the verify). The 2 s budget starts when
   * this is called, not when the score read finished — call it
   * at the same point the routes used to race, i.e. after the
   * shadow recording in /verify, right after the score read in
   * /link/wallet.
   */
  waitForAge: () => Promise<number | null>;
}

/**
 * Live score read + wallet-age lookup started in parallel with it.
 * Throws when the score read itself throws (the /verify route
 * lets that surface as a 500; /link/wallet catches it and answers
 * 503 RPC_UNAVAILABLE — same as before, the decision stays in
 * the route).
 */
export async function scoreWithAge(address: string): Promise<ScoredWallet> {
  const agePromise = startWalletAgeLookup(address);
  const live = await humanityScore(address);
  return {
    live,
    agePromise,
    waitForAge: () =>
      Promise.race([
        agePromise.catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]),
  };
}
