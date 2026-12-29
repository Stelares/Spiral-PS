/**
 * Wallet sign-in message (EIP-4361 / Sign-In with Ethereum) + the
 * EIP-712 typed-data fallback.
 *
 * P2-12 (audit 2026-12-28): the old personal_sign text named
 * spiralid.com but had no structured domain, issued-at or expiry,
 * and the EIP-712 domain had no chainId — a phishing site could
 * relay a freshly issued nonce and the signature was
 * chain-agnostic. The message is now EIP-4361: domain, address,
 * statement, URI, version, chain id, nonce, issued-at and
 * expiration time. The EIP-712 domain carries chainId 1.
 *
 * Chain id 1 (Ethereum mainnet): Spiral ID verifies on every chain
 * and never requests a network switch, so the value is a binding
 * statement in the signed text, not a network requirement.
 *
 * No verifyingContract: there is no Spiral ID contract to name, and
 * inventing one would be worse than omitting the optional field.
 *
 * The signed text changes, so a nonce issued before this deploy
 * verifies against the old text and fails: nonces are single-use
 * with a 10-minute TTL, so the user just requests a fresh nonce
 * (in-flight nonces self-heal). Existing sessions are unaffected.
 *
 * The domain/URI are hardcoded, not imported from lib/pass: this
 * module is also imported by the browser bundle (lib/wallet-sign),
 * and lib/pass pulls server-only code (DB, scoring) into it.
 */
export const SIGN_IN_DOMAIN = "spiralid.com";
export const SIGN_IN_URI = "https://spiralid.com";
export const SIGN_IN_CHAIN_ID = 1;
/** Nonce lifetime for the sign-in message: 10 minutes, matching the
 *  server-side nonce TTL (IDENTITY_NONCE_TTL_MS / v2_users nonce). */
export const SIGN_IN_MESSAGE_TTL_MS = 10 * 60 * 1000;

export interface SignInMessageTimes {
  /** When the nonce was issued — the stored nonce creation time, so
   *  the message rebuilt at verify time is byte-identical to the one
   *  the user signed. Never wall-clock "now": issue and verify run
   *  at different times and the text would never match. */
  issuedAt: Date;
  /** issuedAt + SIGN_IN_MESSAGE_TTL_MS. */
  expiresAt: Date;
}

/** Issue/expiry pair for a nonce created at `issuedAt`. */
export function signInMessageTimes(issuedAt: Date): SignInMessageTimes {
  return { issuedAt, expiresAt: new Date(issuedAt.getTime() + SIGN_IN_MESSAGE_TTL_MS) };
}

export function signInMessage(address: string, nonce: string, times?: SignInMessageTimes): string {
  const { issuedAt, expiresAt } = times ?? signInMessageTimes(new Date());
  return [
    `${SIGN_IN_DOMAIN} wants you to sign in with your Ethereum account:`,
    address,
    "",
    "Prove you're human with Spiral ID. This signature does not move funds.",
    "",
    `URI: ${SIGN_IN_URI}`,
    "Version: 1",
    `Chain ID: ${SIGN_IN_CHAIN_ID}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join("\n");
}

/** EIP-712 fallback for wallets that reject personal_sign formats.
 *  The domain carries chainId 1 (P2-12); signing still works on
 *  whatever network the wallet is currently on — verification never
 *  requires a network switch. */
export function signInTypedData(address: string, nonce: string) {
  return {
    domain: { name: "Spiral ID", version: "1", chainId: SIGN_IN_CHAIN_ID },
    types: {
      SignIn: [
        { name: "statement", type: "string" },
        { name: "address", type: "address" },
        { name: "nonce", type: "string" },
      ],
    },
    primaryType: "SignIn" as const,
    message: {
      statement: "Prove you're human with Spiral ID. This signature does not move funds.",
      address: address as `0x${string}`,
      nonce,
    },
  };
}
