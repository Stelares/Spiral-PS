import { z } from "zod";
import { getDb } from "./db";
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

/** `displayName` body shared by register-options and signup-options. */
export const passkeyDisplayNameBodySchema = z.object({
  displayName: z.string().min(1).max(64).optional(),
});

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
