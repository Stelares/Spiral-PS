import { RATE_LIMIT_20_PER_MIN, fail, guardIpLimit, guardOrigin, ok } from "@/lib/http";
import { clearSession, getSession, isRevocationRequired, revokeAllIdentitySessions, revokeAllSessions } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/oidc/revoke-all — "Sign out everywhere" for an
 * identity: revokes ALL identity sessions (any method) via the
 * revoke-all watermark, and the linked wallet's sessions too when the
 * identity session carries a wallet address. Also clears this
 * browser's session cookie (both the .spiralid.com and host-only
 * variants, mirroring /api/auth/logout).
 *
 * P1-4 (2026-12-28): a failed revocation is surfaced, not swallowed.
 * When any revocation was required but could not be recorded, the
 * route answers 503 REVOKE_UNAVAILABLE (the cookie is still cleared,
 * so this browser is signed out) instead of { signedOutEverywhere:
 * true }. In dev/demo mode with no database there is no server-side
 * state to revoke, so the revocations are vacuously satisfied.
 */
export async function POST(request: Request) {
  const origin = guardOrigin(request);
  if (origin) return origin;
  // Stage 2: revoking every session is the most destructive
  // session action; bound per IP as well as by session + CSRF.
  const limited = await guardIpLimit(request, "oidc-revoke-all", RATE_LIMIT_20_PER_MIN, { withHeaders: true });
  if (limited) return limited;
  const session = await getSession().catch(() => null);
  if (!session) return fail("Not signed in", 401, "NOT_SIGNED_IN");
  const host = new URL(request.url).host;
  let revokeFailed = false;
  if (session.identityId) {
    const okRevoked = await revokeAllIdentitySessions(session.identityId).catch(() => false);
    if (!okRevoked && isRevocationRequired()) revokeFailed = true;
  }
  if (session.address) {
    const okRevoked = await revokeAllSessions(session.address).catch(() => false);
    if (!okRevoked && isRevocationRequired()) revokeFailed = true;
  }
  const cleared = await clearSession(host).catch(() => false);
  if (!cleared && isRevocationRequired()) revokeFailed = true;
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const hostOnlyClear = `spiral-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
  if (revokeFailed) {
    const response = fail(
      "Signed out on this device, but not all sessions could be revoked server-side — some stay valid until they expire. Try again.",
      503,
      "REVOKE_UNAVAILABLE",
    );
    response.headers.append("Set-Cookie", hostOnlyClear);
    return response;
  }
  const response = ok({ signedOutEverywhere: true });
  response.headers.append("Set-Cookie", hostOnlyClear);
  return response;
}
