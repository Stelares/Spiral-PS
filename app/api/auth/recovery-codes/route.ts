import { fail, handleError, ok, rateLimit, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";
import { generateRecoveryCodes, IdentityError } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

/**
 * Slice A — recovery codes for an authenticated identity.
 * Generates 10 fresh codes, invalidating all old UNUSED ones, and
 * returns the plaintext codes ONCE. Only hashes are stored, so the
 * codes can never be read back — the user must save them now.
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    const session = await getSession().catch(() => null);
    if (!session?.identityId) return fail("Sign in required", 401, "UNAUTHORIZED");
    if (!(await rateLimit(`recovery-codes:${session.identityId}`, 5, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const codes = await generateRecoveryCodes(session.identityId);
    return ok({ codes });
  } catch (error) {
    if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
    return handleError(error);
  }
}
