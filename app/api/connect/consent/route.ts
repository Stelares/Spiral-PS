import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getPassForAddress } from "@/lib/pass";
import { getVerificationState, getVerificationStateForWalletAddress } from "@/lib/verification";
import { scoreBand } from "@/lib/credential";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit, guardOrigin } from "@/lib/http";
import { narrowScopes } from "@/lib/connect";
import {
  connectSubjectForIdentity,
  connectSubjectForPass,
  issueCodeDB,
  validateAuthorizeRequest,
} from "@/lib/connect-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/connect/consent — the consent page's decision.
 *
 * Approve: issues a DB-backed, single-use authorization code bound
 * to the PKCE challenge + redirect URI + nonce, then redirects to
 * the client's redirect URI with `code` + `state`. The code carries
 * only the scopes the user left checked on the consent page
 * (per-scope consent — the grant narrows the request, never widens
 * it; `openid` is always included).
 * Deny: redirects with `error=access_denied` + `state`.
 *
 * The subject is the pairwise pseudonym for (pass, client) — the
 * client never learns the wallet, the pass id or the exact score.
 */
export async function POST(request: Request) {
  // Origin failure is OAuth JSON here, not the fail() envelope —
  // guardOrigin takes the factory. The IP limit answers with the
  // standard RateLimit headers (withHeaders), as before.
  const origin = guardOrigin(request, {
    originResponse: () =>
      NextResponse.json(
        { error: "invalid_request", error_description: "Cross-origin request rejected" },
        { status: 403 },
      ),
  });
  if (origin) return origin;
  // Stage 2: per-IP bound — consent mints a single-use auth code.
  const limited = await guardIpLimit(request, "connect-consent", RATE_LIMIT_60_PER_MIN, { withHeaders: true });
  if (limited) return limited;
  const session = await getSession().catch(() => null);
  if (!session) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Sign-in required" },
      { status: 401 },
    );
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Expected a form submission" },
      { status: 400 },
    );
  }
  const decision = form.get("decision");
  const params = new URLSearchParams();
  for (const key of [
    "response_type", "client_id", "redirect_uri", "scope", "state", "nonce",
    "code_challenge", "code_challenge_method",
  ]) {
    const value = form.get(key);
    if (typeof value === "string") params.set(key, value);
  }
  const result = await validateAuthorizeRequest(params).catch(() => null);
  if (!result || !result.ok) {
    return NextResponse.json(
      {
        error: result && !result.ok ? result.error : "server_error",
        error_description:
          result && !result.ok ? result.errorDescription : "authorization validation failed",
      },
      { status: 400 },
    );
  }
  const { request: authRequest } = result;
  const redirectWith = (extra: Record<string, string>): NextResponse => {
    const dest = new URL(authRequest.redirectUri);
    for (const [key, value] of Object.entries(extra)) dest.searchParams.set(key, value);
    // 303: POST/Redirect/GET — the browser must load the callback as a
    // clean GET. A bare redirect() defaults to 307, which re-POSTs the
    // whole consent form body to the callback URL.
    return NextResponse.redirect(dest, 303);
  };
  if (decision !== "approve") {
    return redirectWith({ error: "access_denied", state: authRequest.state });
  }
  const pass = session.address
    ? await getPassForAddress(session.address).catch(() => null)
    : null;
  // Basic Verified (2026-12-18): a wallet-free identity (Google /
  // passkey + fresh human check) can consent without a Spiral Pass
  // — the subject is the pairwise pseudonym for (identity, client),
  // which differs from the pass-based subject the same person gets
  // after linking a wallet (see connectSubjectForIdentity). Without
  // a pass there is no wallet score and no handle to release, so
  // `score_band` and `profile-minimal` are dropped from the grant
  // even when requested — a claim that does not exist is never
  // released as a value. An identity with neither a pass nor an
  // identity id has nothing to prove with and is still denied.
  const hasIdentity = Boolean(session.identityId);
  if (!pass && !hasIdentity) {
    // A signed-in user without a Spiral Pass has nothing to prove
    // with yet — deny rather than mint a subject for a stranger.
    return redirectWith({ error: "access_denied", state: authRequest.state });
  }
  const subject = pass
    ? connectSubjectForPass(pass.id, authRequest.clientId)
    : connectSubjectForIdentity(session.identityId as string, authRequest.clientId);
  // Per-scope consent: the authorize page sends one `granted_scope`
  // checkbox per requested scope (openid is disabled there — it is
  // always granted, since a consent without openid is not a sign-in).
  // The grant can only narrow the request, never widen it: tampered
  // values are dropped by narrowScopes. Browsers submit neither
  // unticked nor disabled boxes, so no fields at all means the user
  // left every optional permission off: openid only.
  const grantedFields = form.getAll("granted_scope").filter((v): v is string => typeof v === "string");
  let scopes = narrowScopes(authRequest.scopes, grantedFields);
  if (!pass) {
    // No pass: no score band and no handle exist to release.
    scopes = scopes.filter((scope) => scope !== "score_band" && scope !== "profile-minimal");
  }
  // P1: verifiedHuman in the Connect profile is the current Verified
  // Human state (DB-read), not the wallet score seal on the pass.
  // Basic Verified rides in the same profile, from the same fresh
  // state read — an identity session reads by identity id, a
  // wallet session by wallet address.
  const state = session.identityId
    ? await getVerificationState(session.identityId).catch(() => null)
    : await getVerificationStateForWalletAddress(session.address).catch(() => null);
  const { code } = await issueCodeDB({
    clientId: authRequest.clientId,
    subject,
    redirectUri: authRequest.redirectUri,
    scopes,
    codeChallenge: authRequest.codeChallenge,
    nonce: authRequest.nonce,
    profile: {
      verifiedHuman: state?.verifiedHuman ?? false,
      basicVerified: state?.basicVerified ?? false,
      scoreBand: pass ? scoreBand(pass.score) : "below-50",
      handle: pass?.handle ?? null,
      authTime: Math.floor(session.createdAt / 1000),
    },
    owner: pass ? { passId: pass.id } : { identityId: session.identityId as string },
  });
  return redirectWith({ code, state: authRequest.state });
}
