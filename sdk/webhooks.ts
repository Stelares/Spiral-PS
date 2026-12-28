// SPDX-License-Identifier: Apache-2.0
import type { WebhookEventType, WebhookHeaders } from "./types";

/**
 * Spiral ID SDK — signed-webhook verification (receiver side).
 *
 * Same algorithm as the server (lib/webhooks.ts, DEVELOPER-API.md §4):
 * HMAC-SHA256 over `timestamp + "." + rawBody`, hex-encoded, sent as
 * `Spiral-Signature: v1=<hex>`. Receivers must:
 *   1. Reject when |now - Spiral-Timestamp| > 300s (5-minute replay window).
 *   2. Recompute the HMAC with the stored secret and compare in
 *      constant time; reject on mismatch.
 *   3. Deduplicate by Spiral-Idempotency-Key (keep keys ≥ 24h).
 *
 * This module uses WebCrypto, so it runs in browsers, edge workers
 * and Node 22 — no node:crypto import. Secrets come from the
 * environment (or your secret store) and are never logged.
 *
 *   import { verifyWebhookSignature } from "@spiral-id/sdk/webhooks";
 *   const result = await verifyWebhookSignature({
 *     secret: process.env.SPIRAL_WEBHOOK_SECRET,
 *     rawBody: await request.text(), // raw bytes, exactly as received
 *     timestamp: request.headers.get("Spiral-Timestamp") ?? "",
 *     signature: request.headers.get("Spiral-Signature") ?? "",
 *   });
 *   if (!result.valid) return new Response("bad signature", { status: 401 });
 *   // Then deduplicate by the idempotency key before processing.
 */

/** Replay window: reject timestamps older/newer than 5 minutes. */
export const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;

export interface VerifyWebhookSignatureInput {
  /** The endpoint secret (`whsec_…`). During rotation, pass both secrets. */
  secret: string | string[];
  /** Raw request body, exactly as received — never re-serialized JSON. */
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

function hexEncode(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacHex(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return hexEncode(mac);
}

/** Constant-time comparison of two equal-length hex strings. */
function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verify a delivery's signature. Accepts one secret, or several
 * during rotation (current + previous — both are accepted until the
 * previous secret expires, 7 days).
 */
export async function verifyWebhookSignature(
  input: VerifyWebhookSignatureInput,
): Promise<VerifyWebhookSignatureResult> {
  const secrets = Array.isArray(input.secret) ? input.secret : [input.secret];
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
  const prefix = "v1=";
  if (!input.signature.startsWith(prefix)) {
    return { valid: false, reason: "malformed-signature" };
  }
  const presented = input.signature.slice(prefix.length);
  if (!/^[0-9a-f]{64}$/.test(presented)) {
    return { valid: false, reason: "malformed-signature" };
  }

  for (const secret of secrets) {
    const expected = await hmacHex(secret, timestamp, input.rawBody);
    if (constantTimeEqualHex(presented, expected)) {
      return { valid: true };
    }
  }
  return { valid: false, reason: "signature-mismatch" };
}

/**
 * Sign a payload (for senders and tests). Returns the `v1=<hex>`
 * header value. The body must be the exact string that is sent.
 */
export async function signWebhookEvent(
  secret: string,
  body: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  return `v1=${await hmacHex(secret, timestamp, body)}`;
}

/**
 * Read the four Spiral-* headers out of a Headers object or a plain
 * record. Returns null when the signature or timestamp is missing.
 */
export function parseWebhookHeaders(
  headers: Headers | Record<string, string | string[] | undefined>,
): WebhookHeaders | null {
  const get = (name: string): string | undefined => {
    if (typeof (headers as Headers).get === "function") {
      return (headers as Headers).get(name) ?? undefined;
    }
    const value = (headers as Record<string, string | string[] | undefined>)[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const signature = get("Spiral-Signature");
  const timestamp = get("Spiral-Timestamp");
  const idempotencyKey = get("Spiral-Idempotency-Key");
  const event = get("Spiral-Event") as WebhookEventType | undefined;
  if (!signature || !timestamp || !idempotencyKey || !event) return null;
  return { signature, timestamp, idempotencyKey, event };
}
