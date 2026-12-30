import { NextResponse } from "next/server";
import { RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, fail, rateLimit } from "@/lib/http";
import {
  buildAuthorizeUrl,
  discoverProvider,
  getProviderStatus,
  isOidcProvider,
  newOidcState,
  OIDC_STATE_COOKIE,
  providerNotConfiguredBody,
  recordOidcState,
  sanitizeNext,
  signOidcState,
  type OidcProvider,
} from "@/lib/oidc";
import { listLinkedAccounts } from "@/lib/auth-identity";
import { requireRecentSignIn } from "@/lib/recent-sign-in";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/oidc/[provider]/start — begins a Google sign-in.
 *
 * Unconfigured provider (no env vars): 501 with the setup info, never
 * a fake login. Configured: creates a signed state+nonce cookie
 * (HMAC, 10-min TTL, HttpOnly — never localStorage) and redirects to
 * the provider's authorize URL (scope: openid email profile).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;
  if (!isOidcProvider(provider)) {
    return fail("Unknown provider", 404, "UNKNOWN_PROVIDER");
  }
  const status = getProviderStatus(provider as OidcProvider);
  if (!status.configured) {
    return NextResponse.json(
      { success: false, error: { message: status.reason, code: "PROVIDER_NOT_CONFIGURED" }, ...providerNotConfiguredBody(provider as OidcProvider) },
      { status: 501 },
    );
  }
  if (!(await rateLimit(clientKey(request, `oidc-start:${provider}`), RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
    return fail("Too many requests", 429, "RATE_LIMITED");
  }
  const url = new URL(request.url);
  // Adding this provider to the account needs a recent sign-in; say so
  // before the round trip. Signing in again with it is always allowed.
  const session = await getSession().catch(() => null);
  if (session) {
    const linked = session.identityId ? await listLinkedAccounts(session.identityId).catch(() => []) : [];
    if (!linked.some((account) => account.provider === provider) && (await requireRecentSignIn(session))) {
      return NextResponse.redirect(new URL("/auth/account?error=recent_auth", url.origin));
    }
  }
  const state = newOidcState(
    provider as OidcProvider,
    sanitizeNext(url.searchParams.get("next")),
  );
  // P2-6 — single-use: record the state server-side before redirecting.
  // If the store cannot record it, fail closed instead of issuing a
  // state the callback could never consume exactly once.
  const recorded = await recordOidcState(state.state).catch(() => false);
  if (!recorded) return fail("Could not start sign-in", 502, "OIDC_STATE_STORE_FAILED");
  const redirectUri = `${url.origin}/api/auth/oidc/${provider}/callback`;
  let discovered;
  try {
    discovered = await discoverProvider(provider as OidcProvider);
  } catch {
    return fail("Provider discovery failed", 502, "OIDC_DISCOVERY_FAILED");
  }
  const authorizeUrl = buildAuthorizeUrl(provider as OidcProvider, discovered, {
    redirectUri,
    state: state.state,
    nonce: state.nonce,
  });
  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(OIDC_STATE_COOKIE, signOidcState(state), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/oidc",
    maxAge: 600,
  });
  return response;
}
