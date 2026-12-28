import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { clearSession, isRevocationRequired, parseSessionToken } from "@/lib/session";
import { getPassForAddress } from "@/lib/pass";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, fail, guardOrigin, rateLimitInfo, rateLimited } from "@/lib/http";
import {
  connectSubjectForIdentity,
  connectSubjectForPass,
  getConnectClient,
  revokeAllRefreshTokensForUser,
  revokeAuthorizationDB,
} from "@/lib/connect-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/connect/logout — OIDC RP-Initiated Logout (subset).
 *
 * P2-2 (2026-12-28): logout is a POST, not a GET. A state-changing
 * GET let any link log the victim out and kill their integrations'
 * refresh tokens (logout CSRF / token-revocation DoS); SameSite=Lax
 * sends cookies on top-level GET navigations. GET now answers 405.
 *
 * The call clears the Spiral session and revokes EVERY refresh
 * token for the signed-in user — across all clients, even when no
 * client_id is given (before, a logout without client_id cleared
 * only the Spiral session and the refresh token stayed able to mint
 * access tokens for 30 days). Per-client authorization revocation
 * still needs the client named: logout kills tokens everywhere,
 * it does not withdraw consent everywhere.
 *
 * Parameters (query string or JSON body; query wins):
 * client_id, post_logout_redirect_uri. Redirects to
 * post_logout_redirect_uri only when it is registered for the given
 * client; otherwise to the home page.
 *
 * P1-4: when revocation was required but could not be recorded,
 * the route answers 503 REVOKE_UNAVAILABLE (the cookie is still
 * cleared) instead of redirecting as if logout succeeded. Live
 * access tokens are stateless JWTs and stay valid until their
 * 1-hour expiry — refresh revocation stops new ones being minted.
 */
export async function POST(request: Request) {
  const origin = guardOrigin(request);
  if (origin) return origin;
  // Stage 2: per-IP bound — logout revokes refresh tokens per call.
  const ipRate = await rateLimitInfo(clientKey(request, "connect-logout"), RATE_LIMIT_60_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const url = new URL(request.url);
  const body: Record<string, unknown> = await request.json().catch(() => ({}));
  const clientId =
    url.searchParams.get("client_id") ??
    (typeof body.client_id === "string" ? body.client_id : null);
  const postLogoutRedirectUri =
    url.searchParams.get("post_logout_redirect_uri") ??
    (typeof body.post_logout_redirect_uri === "string" ? body.post_logout_redirect_uri : null);

  // The token's own claims identify whose tokens to revoke. This is
  // deliberately NOT getSession(): when getSession fails closed
  // (revocation status uncheckable, e.g. DB unavailable), logout
  // must still attempt the revocation instead of skipping it.
  const store = await cookies();
  const token = store.get("spiral-session")?.value;
  const parsed = token ? await parseSessionToken(token).catch(() => null) : null;
  let revokeFailed = false;
  if (parsed) {
    const { address, identityId } = parsed.claims;
    try {
      const pass = address ? await getPassForAddress(address).catch(() => null) : null;
      await revokeAllRefreshTokensForUser({
        passId: pass?.id ?? null,
        identityId: identityId ?? null,
      });
      if (clientId) {
        // Per-client authorization revocation still needs the client
        // named — for the pass subject and the identity subject alike.
        if (pass) {
          await revokeAuthorizationDB(connectSubjectForPass(pass.id, clientId), clientId);
        }
        if (identityId) {
          await revokeAuthorizationDB(connectSubjectForIdentity(identityId, clientId), clientId);
        }
      }
    } catch {
      revokeFailed = true;
    }
    const cleared = await clearSession(url.host).catch(() => false);
    if (!cleared && isRevocationRequired()) revokeFailed = true;
  }

  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  // clearSession clears the ".spiralid.com" cookie; also clear a
  // legacy host-only cookie, mirroring /api/auth/logout.
  const hostOnlyClear = `spiral-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
  if (revokeFailed) {
    const response = fail(
      "Signed out on this device, but not all sessions and tokens could be revoked — try again.",
      503,
      "REVOKE_UNAVAILABLE",
    );
    response.headers.append("Set-Cookie", hostOnlyClear);
    return response;
  }

  let destination = "/";
  if (clientId && postLogoutRedirectUri) {
    const client = await getConnectClient(clientId).catch(() => null);
    if (client && client.redirectUris.includes(postLogoutRedirectUri)) {
      destination = postLogoutRedirectUri;
    }
  }
  const response = NextResponse.redirect(new URL(destination, request.url));
  response.headers.append("Set-Cookie", hostOnlyClear);
  return response;
}

/**
 * GET is gone: logout is state-changing, and a GET let any link
 * log the victim out (P2-2). Relying parties must POST (form or
 * fetch) to this endpoint; the URL is unchanged.
 */
export async function GET() {
  return fail("Connect logout requires POST", 405, "METHOD_NOT_ALLOWED");
}
