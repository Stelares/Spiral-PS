import { NextResponse } from "next/server";
import { getSession, clearSession } from "@/lib/session";
import { getPassForAddress } from "@/lib/pass";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";
import {
  connectSubjectForPass,
  getConnectClient,
  revokeAllRefreshTokens,
  revokeAuthorizationDB,
} from "@/lib/connect-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/connect/logout — OIDC RP-Initiated Logout (subset).
 *
 * Clears the Spiral session and revokes every refresh token for the
 * signed-in user (and, when a client_id is given, that client's
 * authorization). Redirects to post_logout_redirect_uri only when
 * it is registered for the given client; otherwise to the home page.
 */
export async function GET(request: Request) {
  // Stage 2: per-IP bound — logout revokes refresh tokens per call.
  const ipRate = await rateLimitInfo(clientKey(request, "connect-logout"), RATE_LIMIT_60_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const url = new URL(request.url);
  const clientId = url.searchParams.get("client_id");
  const postLogoutRedirectUri = url.searchParams.get("post_logout_redirect_uri");

  const session = await getSession().catch(() => null);
  if (session) {
    const pass = await getPassForAddress(session.address).catch(() => null);
    if (pass && clientId) {
      // The subject is pairwise per (pass, client), so refresh
      // tokens can only be revoked for the client named here. A
      // logout without client_id clears the session only — a
      // per-client logout needs the client_id.
      const subject = connectSubjectForPass(pass.id, clientId);
      await revokeAllRefreshTokens(subject).catch(() => 0);
      await revokeAuthorizationDB(subject, clientId).catch(() => null);
    }
    await clearSession(url.host).catch(() => null);
  }

  let destination = "/";
  if (clientId && postLogoutRedirectUri) {
    const client = await getConnectClient(clientId).catch(() => null);
    if (client && client.redirectUris.includes(postLogoutRedirectUri)) {
      destination = postLogoutRedirectUri;
    }
  }
  const response = NextResponse.redirect(new URL(destination, request.url));
  // clearSession clears the ".spiralid.com" cookie; also clear a
  // legacy host-only cookie, mirroring /api/auth/logout.
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append(
    "Set-Cookie",
    `spiral-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
  );
  return response;
}
