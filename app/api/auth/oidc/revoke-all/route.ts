import { clientKey, fail, ok, rateLimitInfo, rateLimited, sameOrigin } from "@/lib/http";
import { clearSession, getSession, revokeAllIdentitySessions, revokeAllSessions } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/oidc/revoke-all — "Sign out everywhere" for an
 * identity: revokes ALL identity sessions (any method) via the
 * revoke-all watermark, and the linked wallet's sessions too when the
 * identity session carries a wallet address. Also clears this
 * browser's session cookie (both the .spiralid.com and host-only
 * variants, mirroring /api/auth/logout).
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
  // Stage 2: revoking every session is the most destructive
  // session action; bound per IP as well as by session + CSRF.
  const ipRate = await rateLimitInfo(clientKey(request, "oidc-revoke-all"), 20, 60_000);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const session = await getSession().catch(() => null);
  if (!session) return fail("Not signed in", 401, "NOT_SIGNED_IN");
  const host = new URL(request.url).host;
  if (session.identityId) {
    await revokeAllIdentitySessions(session.identityId).catch(() => null);
  }
  if (session.address) {
    await revokeAllSessions(session.address).catch(() => null);
  }
  await clearSession(host).catch(() => null);
  const response = ok({ signedOutEverywhere: true });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append(
    "Set-Cookie",
    `spiral-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
  );
  return response;
}
