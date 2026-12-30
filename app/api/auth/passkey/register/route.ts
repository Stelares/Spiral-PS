import { ensurePasskeyDbReady, passkeyRegistrationBodySchema } from "@/lib/passkey-routes";
import { PasskeyError, verifyRegistration } from "@/lib/passkey";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_10_PER_MIN, readJson } from "@/lib/http";
import { requireRecentSignIn } from "@/lib/recent-sign-in";
import { getSession } from "@/lib/session";
import { IdentityError, hashSubject, linkAccount } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

const bodySchema = passkeyRegistrationBodySchema;

export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-register", limit: RATE_LIMIT_10_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    const identityKey = session.identityId ?? session.address;
    if (!identityKey) return fail("Sign in first", 401, "UNAUTHORIZED");
    const refused = await requireRecentSignIn(session);
    if (refused) return refused;
    const { challenge, response } = bodySchema.parse(await readJson(request));
    if (!(await ensurePasskeyDbReady())) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const result = await verifyRegistration(identityKey, challenge, response, request.headers.get("host"));
    // Reconciliation: when the session carries a real identity id,
    // record the passkey as a linked login method on it (idempotent,
    // never auto-merges). Wallet-only sessions keep the legacy
    // wallet-address key and need no linked-account row. A failure
    // here must reach the user: an unlinked passkey cannot sign in.
    if (session.identityId) {
      await linkAccount(
        session.identityId,
        "passkey",
        hashSubject(result.credentialId),
        "Passkey",
      );
    }
    return ok({
      // The full credential id is NOT returned: the browser just
      // created this credential and already knows its id, and the
      // client never uses the echoed value (P2-9, 2026-12-20).
      // A passkey proves possession of a device credential. It does
      // NOT prove humanity and never changes the score or seal.
      note: "Passkey registered. It signs you in on this device — it does not prove you are human.",
    });
  } catch (error) {
    if (error instanceof PasskeyError) {
      // DUP-R3: this mapping is deliberately NOT unified with
      // signup (which answers every PasskeyError with 400).
      // CREDENTIAL_TAKEN → 409 here vs 400 there is a contract
      // difference, pending a decision — see the coordinator
      // report.
      const status =
        error.code === "CREDENTIAL_TAKEN" ? 409 : error.code === "CHALLENGE_INVALID" ? 400 : 400;
      return fail(error.message, status, error.code);
    }
    if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
    return handleError(error);
  }
}
