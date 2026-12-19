/**
 * Spiral ID SDK — public types.
 *
 * These mirror the live GET /api/verify contract (see
 * DEVELOPER-API.md). A social pass is NEVER verifiedHuman: check
 * `verifiedHuman` for the strong proof and `communityVerified` only
 * for low-value use.
 */

export type VerifyMethod = "wallet" | "social";

/** What GET /api/verify/<passId|handle|shortCode> returns. */
export interface VerifyPassResponse {
  id: string;
  handle: string | null;
  shortCode: string | null;
  score: number;
  isVerified: boolean;
  /** The strong proof. False for every social pass, by design. */
  verifiedHuman: boolean;
  method: VerifyMethod;
  /** Only present when method === "social". */
  communityVerified?: boolean;
  /** Masked wallet (0x1234…abcd) or null for social passes. */
  wallet: string | null;
  memberSince: string | null;
  passUrl: string;
}

/** What GET /api/verify/<0xWallet> returns (live score, no pass). */
export interface VerifyWalletResponse {
  address: string;
  score: number;
  isVerified: boolean;
  verifiedHuman: boolean;
}

/** Machine-readable error codes from the API (see DEVELOPER-API.md). */
export type SpiralApiErrorCode =
  | "NOT_FOUND"
  | "INVALID_API_KEY"
  | "RATE_LIMITED"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR"
  | "ERROR"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE";

/** Payload of a verified Ed25519 credential (offline, via JWKS). */
export interface VerifiedCredential {
  verifiedHuman: boolean;
  scoreBand: "below-50" | "50-74" | "75-100";
  /** Pairwise pseudonym for this audience — unlinkable across audiences. */
  subject: string;
  audience: string;
  issuer: string;
  expiresAt: Date;
}
