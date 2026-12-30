import { z } from "zod";
import { ensurePasskeyDbReady, passkeyRegistrationBodySchema } from "@/lib/passkey-routes";
import { PasskeyError, verifyRegistration } from "@/lib/passkey";
import {
  IdentityError,
  generateRecoveryCodes,
  getIdentityById,
  hashSubject,
  linkAccount,
  listLinkedAccounts,
} from "@/lib/auth-identity";
import { createIdentitySession, isSessionConfigured } from "@/lib/session";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_10_PER_MIN, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = passkeyRegistrationBodySchema.extend({
  identityId: z.string().min(1).max(128),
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
 *
 * DUP-R3: the registration body schema and the ensure-schema
 * preamble are shared with register (lib/passkey-routes.ts). The
 * flow stays different: no session here — the passkey is linked,
 * the session is minted and recovery codes are returned. Error
 * mapping also stays different (every PasskeyError → 400 here,
 * vs CREDENTIAL_TAKEN → 409 in register) — contract difference,
 * pending a decision.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-signup", limit: RATE_LIMIT_10_PER_MIN });
    if (guard) return guard;
    if (!isSessionConfigured()) return fail("Session not configured", 503, "NOT_CONFIGURED");
    const { identityId, challenge, response } = bodySchema.parse(await readJson(request));
    if (!(await ensurePasskeyDbReady())) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const identity = await getIdentityById(identityId);
    if (!identity) return fail("Account creation did not start here", 400, "IDENTITY_NOT_FOUND");
    // This route opens an account; it never changes an existing one.
    if ((await listLinkedAccounts(identityId)).length > 0) {
      return fail("This account already exists. Sign in instead.", 409, "ACCOUNT_EXISTS");
    }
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
      { address: null, methods: ["passkey"], signedInAt: Date.now() },
      request.headers.get("host"),
    );
    return ok({ recoveryCodes });
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
    return handleError(error);
  }
}
