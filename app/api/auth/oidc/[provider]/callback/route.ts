import { NextResponse, type NextRequest } from "next/server";
import { RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, fail, rateLimit } from "@/lib/http";
import {
  createIdentity,
  findIdentityByLinkedAccount,
  getLinkedWalletAddress,
  hashSubject,
  linkAccount,
} from "@/lib/auth-identity";
import {
  dbOidcStore,
  consumeOidcState,
  discoverProvider,
  exchangeCode,
  getProviderStatus,
  hashEmail,
  identityMethods,
  isOidcProvider,
  maskEmail,
  providerSubjectHash,
  resolveOidcLogin,
  sanitizeNext,
  verifyIdToken,
  verifyOidcState,
  OIDC_STATE_COOKIE,
  providerNotConfiguredBody,
  type OidcProvider,
} from "@/lib/oidc";
import { maskAddress } from "@/lib/pass";
import { requireRecentSignIn } from "@/lib/recent-sign-in";
import { createIdentitySession, getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/oidc/[provider]/callback — finishes a Google sign-in.
 *
 * Validates the signed state+nonce cookie, exchanges the code, verifies
 * the id_token (signature, iss, aud, exp, nonce), then resolves the
 * identity (see resolveOidcLogin in lib/oidc.ts): sign in by linked
 * provider subject, link to the current identity when signed in, or
 * create a new identity. An email that already exists under a different
 * identity NEVER merges — the new identity is created separately and
 * the user is told so on the account page (?notice=email-exists).
 *
 * A wallet-only session upgrades cleanly: the wallet is bound to a
 * (new or existing) identity first, then the provider links to it.
 * No raw sub or email is ever logged.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;
  return handleCallback(request, provider, new URL(request.url));
}

async function handleCallback(
  request: NextRequest,
  provider: string,
  url: URL,
) {
  if (!isOidcProvider(provider)) {
    return fail("Unknown provider", 404, "UNKNOWN_PROVIDER");
  }
  const providerName = provider as OidcProvider;
  const session = await getSession().catch(() => null);
  const signInWithError = (error: string) => {
    // The sign-in page sends signed-in users away, error and all.
    const page = session ? "/auth/account" : "/auth/sign-in";
    const dest = new URL(`${page}?error=${encodeURIComponent(error)}`, url.origin);
    const response = NextResponse.redirect(dest);
    response.cookies.set(OIDC_STATE_COOKIE, "", { path: "/api/auth/oidc", maxAge: 0 });
    return response;
  };

  if (url.searchParams.get("error")) return signInWithError("provider_error");
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  if (!code || !stateParam) return signInWithError("provider_error");

  const status = getProviderStatus(providerName);
  if (!status.configured) {
    return NextResponse.json(
      { success: false, error: { message: status.reason, code: "PROVIDER_NOT_CONFIGURED" }, ...providerNotConfiguredBody(providerName) },
      { status: 501 },
    );
  }
  if (!(await rateLimit(clientKey(request, `oidc-callback:${provider}`), RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
    return signInWithError("rate_limited");
  }

  const saved = verifyOidcState(request.cookies.get(OIDC_STATE_COOKIE)?.value ?? "");
  if (!saved || saved.provider !== providerName || saved.state !== stateParam) {
    return signInWithError("state_mismatch");
  }
  // P2-6 — single-use: consume the state atomically BEFORE the code
  // exchange. A second presentation of the same signed state (second
  // authorization code inside the 10-min TTL) finds nothing to
  // consume and is rejected here.
  const firstUse = await consumeOidcState(saved.state).catch(() => false);
  if (!firstUse) return signInWithError("state_mismatch");

  const redirectUri = `${url.origin}/api/auth/oidc/${provider}/callback`;
  let discovered;
  try {
    discovered = await discoverProvider(providerName);
  } catch {
    return signInWithError("discovery_failed");
  }
  let tokens;
  try {
    tokens = await exchangeCode(providerName, code, redirectUri, discovered);
  } catch {
    return signInWithError("code_exchange_failed");
  }
  let claims;
  try {
    claims = await verifyIdToken(providerName, tokens.idToken, {
      nonce: saved.nonce,
      jwksUri: discovered.jwksUri,
    });
  } catch {
    return signInWithError("invalid_token");
  }

  const subjectHash = providerSubjectHash(claims.iss, claims.sub);
  const emailHashValue = claims.email ? hashEmail(claims.email) : undefined;
  const display = claims.email ? maskEmail(claims.email) : null;

  let currentIdentityId = session?.identityId ?? null;
  const address = session?.address || null;

  // Wallet-only session: bind the wallet to an identity first, so the
  // provider links to the same person instead of a second identity.
  if (!currentIdentityId && address) {
    try {
      const walletHash = hashSubject(address);
      let walletIdentity = await findIdentityByLinkedAccount("wallet", walletHash);
      if (!walletIdentity) {
        walletIdentity = await createIdentity();
        await linkAccount(walletIdentity.id, "wallet", walletHash, maskAddress(address), {
          secret: address.toLowerCase(),
        });
      }
      currentIdentityId = walletIdentity.id;
    } catch {
      return signInWithError("identity_error");
    }
  }

  if (session && !(await findIdentityByLinkedAccount(providerName, subjectHash).catch(() => null))) {
    if (await requireRecentSignIn(session)) return signInWithError("recent_auth");
  }

  let resolution;
  try {
    resolution = await resolveOidcLogin(
      {
        provider: providerName,
        subjectHash,
        emailHash: emailHashValue,
        display,
        currentIdentityId,
      },
      dbOidcStore,
    );
  } catch {
    return signInWithError("identity_error");
  }
  if (resolution.action === "provider-taken") return signInWithError("provider_taken");

  // Mint the identity session. The wallet address comes from this
  // browser's session when present, else from the identity's linked
  // wallet (stored encrypted) — so a returning Google sign-in
  // restores the wallet address without re-signing. A social-only
  // identity with no linked wallet stays without one: social login is
  // never proof of humanity. The session carries NO verification
  // snapshot (P1): whether the identity holds a seal is read fresh
  // from the DB by lib/verification.ts, never minted into the token.
  const walletAddress =
    address ?? (await getLinkedWalletAddress(resolution.identityId).catch(() => null));
  const methods = await identityMethods(resolution.identityId);
  await createIdentitySession(
    resolution.identityId,
    {
      address: walletAddress || null,
      methods,
      signedInAt: resolution.action === "linked" && session ? session.createdAt : Date.now(),
    },
    new URL(request.url).host,
  );

  const next = sanitizeNext(saved.next);
  const dest = resolution.emailNotice
    ? new URL("/auth/account?notice=email-exists", url.origin)
    : next
      ? new URL(next, url.origin)
      : new URL(APP_URL);
  const response = NextResponse.redirect(dest);
  response.cookies.set(OIDC_STATE_COOKIE, "", { path: "/api/auth/oidc", maxAge: 0 });
  return response;
}
