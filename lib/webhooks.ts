import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sha256Scoped } from "./crypto";

/**
 * Phase 5 — signed webhooks for verification-status changes.
 *
 * Signing contract (DEVELOPER-API.md §4, unchanged from the design):
 * HMAC-SHA256 over `timestamp + "." + rawBody`, hex-encoded, sent as
 * `Spiral-Signature: v1=<hex>`, with `Spiral-Timestamp` (Unix seconds),
 * `Spiral-Idempotency-Key` (`evt_…`, stable across retries of one
 * delivery) and `Spiral-Event`. Receivers reject when the timestamp is
 * more than 5 minutes old and deduplicate by idempotency key (≥ 24h).
 *
 * This module is pure signing/verification plus payload types. It
 * sends nothing: delivery lives in lib/webhooks-delivery.ts and is
 * disabled by default (no endpoints are registered and no HTTP
 * request leaves the machine unless Dev configures endpoints +
 * secrets). Emission points call `emitWebhookEvent`, which is
 * fail-open logging only — it never throws and never blocks the
 * live verification flow.
 *
 * Privacy: payloads carry the pass id/handle, the seal state and the
 * score BAND only. They never carry a wallet address, an exact score,
 * or any private field, and a private pass produces no webhook at
 * all (emission points must check `isPublic` before emitting).
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Webhook event types. These are the implemented names for the design
 * section's planned events: `pass.verified` → `verification.granted`,
 * `pass.revoked` → `verification.revoked`, `pass.score_changed` →
 * `verification.changed`.
 */
export type WebhookEventType =
  | "verification.granted"
  | "verification.revoked"
  | "verification.changed";

/** Seal state carried in a payload — never a wallet or an exact score. */
export type WebhookSeal = "verified-human" | "basic" | "community" | "none";

/** Coarse score band, the same three bands the credential uses. */
export type WebhookScoreBand = "below-50" | "50-74" | "75-100";

/** What a receiver gets in the POST body. No wallet, no exact score. */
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
  /** Seal state before the event, when the emitter knew it. */
  previousSeal?: WebhookSeal;
  /** Coarse band only — null when the emitter did not know the score. */
  scoreBand: WebhookScoreBand | null;
}

/** A signed event, ready to POST: body + the four Spiral-* headers. */
export interface SignedWebhookEvent {
  id: string;
  type: WebhookEventType;
  /** Unix seconds when the event was signed. */
  timestamp: number;
  idempotencyKey: string;
  /** `v1=<hex hmac>`. */
  signature: string;
  /** Canonical JSON body — sign and send exactly this string. */
  body: string;
  headers: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Constants (the contract — do not change without a version bump)
// ---------------------------------------------------------------------------

/** Replay window: receivers reject timestamps older/newer than this. */
export const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;
/** How long receivers must keep idempotency keys (≥ 24h). */
export const WEBHOOK_IDEMPOTENCY_RETENTION_HOURS = 24;
/** Signature header value prefix. */
export const WEBHOOK_SIGNATURE_VERSION = "v1";

// ---------------------------------------------------------------------------
// Payload helpers (pure)
// ---------------------------------------------------------------------------

/** Fresh event id, also used as the idempotency key. */
export function newWebhookEventId(): string {
  return `evt_${randomBytes(16).toString("hex")}`;
}

/**
 * Score points (0–100) to a coarse band. Cutoffs mirror the V1 bar in
 * lib/score.ts (VERIFIED_THRESHOLD 50, SCORE_BAND_HIGH_THRESHOLD 75);
 * this function only re-expresses them as a band, it never moves them.
 */
export function scoreBandFromPoints(points: number): WebhookScoreBand {
  if (points >= 75) return "75-100";
  if (points >= 50) return "50-74";
  return "below-50";
}

/** Build a payload. Callers must only emit for public passes. */
export function buildWebhookEvent(
  type: WebhookEventType,
  input: {
    passId: string;
    handle?: string | null;
    seal: WebhookSeal;
    previousSeal?: WebhookSeal;
    scoreBand?: WebhookScoreBand | null;
    createdAt?: Date;
    id?: string;
  },
): WebhookEventPayload {
  const payload: WebhookEventPayload = {
    id: input.id ?? newWebhookEventId(),
    type,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    pass: { id: input.passId, handle: input.handle ?? null },
    seal: input.seal,
    scoreBand: input.scoreBand ?? null,
  };
  if (input.previousSeal) payload.previousSeal = input.previousSeal;
  return payload;
}

// ---------------------------------------------------------------------------
// Signing / verification (pure, node:crypto)
// ---------------------------------------------------------------------------

function hmacHex(secret: string, timestamp: number, body: string): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`, "utf8")
    .digest("hex");
}

/**
 * Sign a payload. The body is the canonical JSON of the payload —
 * receivers must verify against the raw request body, byte for byte.
 */
export function signWebhookEvent(
  secret: string,
  payload: WebhookEventPayload,
  opts: { timestamp?: number; id?: string } = {},
): SignedWebhookEvent {
  const body = JSON.stringify(payload);
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = `${WEBHOOK_SIGNATURE_VERSION}=${hmacHex(secret, timestamp, body)}`;
  return {
    id: payload.id,
    type: payload.type,
    timestamp,
    idempotencyKey: payload.id,
    signature,
    body,
    headers: {
      "Spiral-Signature": signature,
      "Spiral-Timestamp": String(timestamp),
      "Spiral-Idempotency-Key": payload.id,
      "Spiral-Event": payload.type,
    },
  };
}

export interface VerifyWebhookSignatureInput {
  /** One secret, or several during rotation (current + previous). */
  secrets: string | string[];
  /** Raw request body, exactly as received. */
  rawBody: string;
  /** Value of the Spiral-Timestamp header (Unix seconds). */
  timestamp: string | number;
  /** Value of the Spiral-Signature header (`v1=<hex>`). */
  signature: string;
  /** Injectable clock for tests. Defaults to now. */
  nowMs?: number;
}

export interface VerifyWebhookSignatureResult {
  valid: boolean;
  /** Machine-readable reason when invalid (never includes a secret). */
  reason?:
    | "missing-timestamp"
    | "invalid-timestamp"
    | "timestamp-outside-window"
    | "missing-signature"
    | "malformed-signature"
    | "signature-mismatch";
}

/**
 * Receiver-side verification, server edition (node:crypto). The SDK
 * ships the same algorithm over WebCrypto (sdk/webhooks.ts) so
 * receivers in browsers/edge workers verify identically.
 *
 * 1. Reject when |now - timestamp| > 300s (5-minute replay window).
 * 2. Recompute the HMAC under each candidate secret and compare in
 *    constant time; reject on mismatch.
 * 3. Deduplication by idempotency key is the receiver's job (keep
 *    keys ≥ 24h) — this function does not store state.
 */
export function verifyWebhookSignature(
  input: VerifyWebhookSignatureInput,
): VerifyWebhookSignatureResult {
  const secrets = Array.isArray(input.secrets) ? input.secrets : [input.secrets];
  const nowMs = input.nowMs ?? Date.now();

  if (input.timestamp === undefined || input.timestamp === null || input.timestamp === "") {
    return { valid: false, reason: "missing-timestamp" };
  }
  const timestamp = Number(input.timestamp);
  if (!Number.isFinite(timestamp)) {
    return { valid: false, reason: "invalid-timestamp" };
  }
  if (Math.abs(nowMs / 1000 - timestamp) > WEBHOOK_REPLAY_WINDOW_SECONDS) {
    return { valid: false, reason: "timestamp-outside-window" };
  }

  if (!input.signature) {
    return { valid: false, reason: "missing-signature" };
  }
  const prefix = `${WEBHOOK_SIGNATURE_VERSION}=`;
  if (!input.signature.startsWith(prefix)) {
    return { valid: false, reason: "malformed-signature" };
  }
  const presented = input.signature.slice(prefix.length);
  if (!/^[0-9a-f]{64}$/.test(presented)) {
    return { valid: false, reason: "malformed-signature" };
  }

  const presentedBuf = Buffer.from(presented, "hex");
  for (const secret of secrets) {
    const expectedBuf = Buffer.from(hmacHex(secret, timestamp, input.rawBody), "hex");
    if (
      presentedBuf.length === expectedBuf.length &&
      timingSafeEqual(presentedBuf, expectedBuf)
    ) {
      return { valid: true };
    }
  }
  return { valid: false, reason: "signature-mismatch" };
}

// ---------------------------------------------------------------------------
// Secret provisioning (env only — never committed, never logged)
// ---------------------------------------------------------------------------

/**
 * The signing secret, from the environment only. Returns null when
 * unset — signing is impossible without it, which is the safe
 * default. The raw value is never logged; store only its hash
 * (hashWebhookSecret) if a record of the secret is needed.
 */
export function getWebhookSigningSecret(): string | null {
  const secret = process.env.SPIRALID_WEBHOOK_SIGNING_KEY;
  return secret ? secret : null;
}

/**
 * Scoped SHA-256 hash of a webhook secret, for storage/comparison —
 * the same pattern as API keys (only an HMAC hash is stored
 * server-side). The scope prefix keeps this hash unlinkable from
 * hashes made for other purposes.
 */
export function hashWebhookSecret(secret: string): string {
  return sha256Scoped("webhook-secret", secret);
}

/**
 * Delivery is disabled by default. It turns on only when Dev sets
 * SPIRALID_WEBHOOKS_ENABLED=1 AND registers at least one endpoint
 * (see lib/webhooks-delivery.ts). Signing/verification work
 * regardless — this flag gates sending only.
 */
export function webhooksEnabled(): boolean {
  return process.env.SPIRALID_WEBHOOKS_ENABLED === "1";
}

// ---------------------------------------------------------------------------
// Emission (fail-open logging only — never blocks the live flow)
// ---------------------------------------------------------------------------

export interface EmitWebhookEventInput {
  type: WebhookEventType;
  passId: string;
  handle?: string | null;
  seal: WebhookSeal;
  previousSeal?: WebhookSeal;
  scoreBand?: WebhookScoreBand | null;
  /** True only for public passes — private passes emit nothing. */
  isPublic: boolean;
}

/**
 * Additive emission point for the verification/seal paths. Builds the
 * event and — while no endpoints are registered — records it as a
 * single log line (event type + id only, never a payload secret or a
 * wallet). Returns the signed event when a signing secret is
 * configured, else the unsigned payload's id, else null for a
 * private pass. Never throws: any failure is swallowed so the live
 * flow that called it is never blocked by webhooks.
 *
 * Actual HTTP delivery is a separate step (lib/webhooks-delivery.ts)
 * and stays disabled until endpoints exist.
 */
export function emitWebhookEvent(
  input: EmitWebhookEventInput,
): SignedWebhookEvent | { id: string } | null {
  try {
    if (!input.isPublic) return null;
    const payload = buildWebhookEvent(input.type, {
      passId: input.passId,
      handle: input.handle,
      seal: input.seal,
      previousSeal: input.previousSeal,
      scoreBand: input.scoreBand,
    });
    const secret = getWebhookSigningSecret();
    if (secret) {
      const signed = signWebhookEvent(secret, payload);
      console.info(
        `[webhooks] event ${signed.type} ${signed.id} signed (delivery ${webhooksEnabled() ? "enabled" : "disabled — local only"})`,
      );
      return signed;
    }
    console.info(
      `[webhooks] event ${payload.type} ${payload.id} (unsigned — no signing secret configured, delivery disabled)`,
    );
    return { id: payload.id };
  } catch {
    // Fail open: webhooks must never break verification.
    return null;
  }
}
