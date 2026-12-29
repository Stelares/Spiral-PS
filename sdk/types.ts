// SPDX-License-Identifier: Apache-2.0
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
  /** Humanity score, 0–100 (whole points; social passes at most 40). */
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

/** What GET /api/verify/<0xWallet> returns (live score, no pass). The
 *  API adds a `verification` block only when that wallet's pass is
 *  public. */
export interface VerifyWalletResponse {
  address: string;
  /** Humanity score, 0–100 (whole points). */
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

/** Signed-webhook event types (DEVELOPER-API.md §4). */
export type WebhookEventType =
  | "verification.granted"
  | "verification.revoked"
  | "verification.changed";

/** Seal state carried in a webhook payload. */
export type WebhookSeal = "verified-human" | "basic" | "community" | "none";

/** Coarse score band carried in a webhook payload — never an exact score. */
export type WebhookScoreBand = "below-50" | "50-74" | "75-100";

/**
 * Webhook event payload. Carries the pass id/handle, the seal state
 * and the score band only — never a wallet address, an exact score,
 * or any private field.
 */
export interface WebhookEventPayload {
  /** Stable per-event id (`evt_…`), also the idempotency key. */
  id: string;
  type: WebhookEventType;
  /** ISO timestamp of the event. */
  createdAt: string;
  pass: {
    id: string;
    /** Null when the pass has no public handle. */
    handle: string | null;
  };
  /** Seal state after the event. */
  seal: WebhookSeal;
  /** Seal state before the event, when known. */
  previousSeal?: WebhookSeal;
  /** Coarse band only — null when the sender did not know the score. */
  scoreBand: WebhookScoreBand | null;
}

/** The four headers on every webhook delivery. */
export interface WebhookHeaders {
  signature: string;
  timestamp: string;
  idempotencyKey: string;
  event: WebhookEventType;
}
