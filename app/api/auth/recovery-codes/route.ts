import { RATE_LIMIT_20_PER_MIN, RATE_LIMIT_5_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, fail, guardIpLimit, guardOrigin, handleError, ok, rateLimit } from "@/lib/http";
import { getSession, sessionIsRecentlyAuthenticated } from "@/lib/session";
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
    const origin = guardOrigin(request);
    if (origin) return origin;
    // Area 5: 20/min per IP with standard headers, mirroring
    // /api/auth/recover (20/min IP + 5/min per identity). The
    // per-identity limit caps one account; the IP limit caps
    // regeneration floods across many sessions from one IP — each
    // regeneration invalidates all old unused codes.
    const limited = await guardIpLimit(request, "recovery-codes-ip", RATE_LIMIT_20_PER_MIN, { withHeaders: true });
    if (limited) return limited;
    const session = await getSession().catch(() => null);
    if (!session?.identityId) return fail("Sign in required", 401, "UNAUTHORIZED");
    // P2-5 — step-up: minting fresh recovery codes needs a session
    // authenticated within the last 15 minutes. A stolen session
    // must not convert a 30-day compromise into persistent takeover.
    // The user just signs in again and retries; the check is on the
    // session's mint time (see sessionIsRecentlyAuthenticated).
    if (!sessionIsRecentlyAuthenticated(session.createdAt)) {
      return fail("Sign in again to generate recovery codes", 403, "RECENT_AUTH_REQUIRED");
    }
    if (!(await rateLimit(`recovery-codes:${session.identityId}`, RATE_LIMIT_5_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const codes = await generateRecoveryCodes(session.identityId);
    return ok({ codes });
  } catch (error) {
    if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
    return handleError(error);
  }
}
