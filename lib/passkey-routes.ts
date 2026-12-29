import { z } from "zod";
import { getDb } from "./db";
import { maskAddress } from "./pass";
import { ensurePasskeySchema, hasDatabase } from "./passkey";

/**
 * Shared passkey-route pieces (DUP-R3).
 *
 * `register-options` vs `signup-options` and `register` vs
 * `signup` repeat the same body schemas, the same
 * `registrationOptions()` / `verifyRegistration()` calls and the
 * same ensure-schema preamble. The shared parts live here; the
 * flow differences stay in the routes:
 * - register-*: a session is required, the key is added to the
 *   signed-in identity (linkAccount only when the session carries
 *   a real identity id).
 * - signup-*: no session, a fresh identity is minted by
 *   signup-options; signup links the passkey, mints the session
 *   and returns one-time recovery codes.
 * - Error mapping is deliberately NOT unified: register answers
 *   CREDENTIAL_TAKEN with 409, signup always answers 400 — that
 *   status divergence is a contract difference, pending a
 *   decision (see the routes' comments).
 */

/** Control characters are never valid in a passkey display name
 *  (OBS-C5): the name ends up verbatim in the device picker
 *  (`user.name`), so trim whitespace and reject C0/C1 controls
 *  and DEL instead of trusting the client's string. */
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/** `displayName` body shared by register-options and signup-options. */
export const passkeyDisplayNameBodySchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((s) => !CONTROL_CHARS.test(s), {
      message: "displayName must not contain control characters",
    })
    .optional(),
});

/** Friendly display name for a passkey when no better name exists. */
export const PASSKEY_DEFAULT_DISPLAY_NAME = "Spiral ID member";

/**
 * Resolve the display name for a passkey added to a signed-in
 * identity (register-options). Priority: explicit name from the
 * client, then the masked wallet address, then the friendly
 * default.
 *
 * N5 (2026-12-20 audit): the fallback used to be the raw identity
 * id — a Google-only session has no wallet address, so the 41-char
 * `identity_…` id ended up as the passkey's display name in the
 * device picker. The identity binding lives in `user.id`
 * (userHandle) via registrationOptions, never in `name`, so the raw
 * id must never reach here.
 */
export function resolveRegisterDisplayName(
  bodyDisplayName: string | undefined,
  walletAddress: string | null | undefined,
): string {
  // OBS-C5: defense in depth behind the schema — never pass a
  // client-supplied name verbatim into `user.name`. A name that
  // is blank after trim or carries control characters falls
  // through to the masked wallet / friendly default instead.
  if (bodyDisplayName) {
    const trimmed = bodyDisplayName.trim();
    if (trimmed.length > 0 && !CONTROL_CHARS.test(trimmed)) return trimmed;
  }
  return maskAddress(walletAddress) ?? PASSKEY_DEFAULT_DISPLAY_NAME;
}

/**
 * Keys a session's passkeys can be stored under. Passkeys registered
 * from a wallet-only session sit under the wallet address, and stay
 * there when that session later becomes an identity session, so both
 * keys belong to the same person.
 */
export function passkeyOwnerKeys(session: { identityId?: string; address: string }): string[] {
  return [session.identityId, session.address].filter((key): key is string => Boolean(key));
}

/** WebAuthn attestation response, shared by register and signup. */
export const passkeyRegistrationResponseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.string(),
  response: z.object({
    clientDataJSON: z.string().min(1),
    attestationObject: z.string().min(1),
    transports: z.array(z.string()).optional(),
  }),
});

/** Registration body shared by register and signup (signup extends
 *  it with `identityId`). */
export const passkeyRegistrationBodySchema = z.object({
  challenge: z.string().min(1),
  response: passkeyRegistrationResponseSchema,
});

/**
 * The ensure-schema preamble every passkey route repeats:
 * database configured + `v2_passkeys` schema ensured (best
 * effort). Returns false when there is no database, so the route
 * can answer 503 DB_UNAVAILABLE at the same point as before.
 */
export async function ensurePasskeyDbReady(): Promise<boolean> {
  if (!hasDatabase()) return false;
  const db = getDb();
  if (db) await ensurePasskeySchema(db).catch(() => null);
  return true;
}
