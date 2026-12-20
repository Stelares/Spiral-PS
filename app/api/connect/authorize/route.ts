import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { validateAuthorizeRequest } from "@/lib/connect-server";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_120_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/connect/authorize — OAuth 2.0 / OIDC authorization endpoint.
 *
 * Validates the request (client, registered redirect URI, scope,
 * state/nonce, PKCE S256). Invalid requests are redirected to the
 * registered redirect URI with an RFC 6749 error, or answered 400
 * when no valid redirect URI is known. Without a Spiral session the
 * user is sent to sign in (wallet or identity) with the authorize
 * URL as the return; with a session they go to the consent page.
 */
export async function GET(request: Request) {
  // Stage 2: per-IP bound — validation does a DB lookup per request.
  const ipRate = await rateLimitInfo(clientKey(request, "connect-authorize"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const url = new URL(request.url);
  const result = await validateAuthorizeRequest(url.searchParams).catch(() => null);
  if (!result) {
    return NextResponse.json(
      { error: "server_error", error_description: "authorization validation failed" },
      { status: 500 },
    );
  }
  if (!result.ok) {
    if (result.redirectUri) {
      const dest = new URL(result.redirectUri);
      dest.searchParams.set("error", result.error);
      dest.searchParams.set("error_description", result.errorDescription);
      if (result.state) dest.searchParams.set("state", result.state);
      return NextResponse.redirect(dest);
    }
    return NextResponse.json(
      { error: result.error, error_description: result.errorDescription },
      { status: 400 },
    );
  }
  const session = await getSession().catch(() => null);
  const authorizeUrl = `/api/connect/authorize${url.search}`;
  if (!session) {
    return NextResponse.redirect(
      new URL(`/auth/sign-in?return=${encodeURIComponent(authorizeUrl)}`, request.url),
    );
  }
  return NextResponse.redirect(new URL(`/connect/authorize${url.search}`, request.url));
}
