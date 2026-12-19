import { z } from "zod";
import { ensurePasskeySchema, hasDatabase, PasskeyError, verifyRegistration } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import {
  IdentityError,
  generateRecoveryCodes,
  getIdentityById,
  hashSubject,
  linkAccount,
} from "@/lib/auth-identity";
import { createIdentitySession, isSessionConfigured } from "@/lib/session";
import { fail, handleError, ok, rateLimit, clientKey, readJson, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

const responseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.string(),
  response: z.object({
    clientDataJSON: z.string().min(1),
    attestationObject: z.string().min(1),
    transports: z.array(z.string()).optional(),
  }),
});

const bodySchema = z.object({
  identityId: z.string().min(1).max(128),
  challenge: z.string().min(1),
  response: responseSchema,
});

/**
 * Complete creating a brand-new Spiral identity with a passkey.
 * Verifies the attestation against the challenge issued by
 * signup-options (bound to this identityId), links the passkey as
 * the identity's first login method, mints the session, and returns
 * one-time recovery codes (shown once in the UI).
 *
 * No wallet, no email, no auto-merge: the identity is fresh, so
 * there is nothing to merge with. The passkey never proves humanity
 * — no seal is granted, and the session carries no verification
 * claim (verification is read fresh from the DB, see lib/session.ts).
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "passkey-signup"), 10, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    if (!isSessionConfigured()) return fail("Session not configured", 503, "NOT_CONFIGURED");
    const { identityId, challenge, response } = bodySchema.parse(await readJson(request));
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const identity = await getIdentityById(identityId);
    if (!identity) return fail("Account creation did not start here", 400, "IDENTITY_NOT_FOUND");
    const { credentialId } = await verifyRegistration(
      identityId,
      challenge,
      response,
      request.headers.get("host"),
    );
    await linkAccount(identityId, "passkey", hashSubject(credentialId), "Passkey");
    const recoveryCodes = await generateRecoveryCodes(identityId);
    await createIdentitySession(
      identityId,
      { address: null, methods: ["passkey"] },
      request.headers.get("host"),
    );
    return ok({ recoveryCodes });
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
    return handleError(error);
  }
}
