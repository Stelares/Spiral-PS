import { z } from "zod";
import { AUDIENCE_RE, credentialEligibility, mintCredential } from "@/lib/credential";
import {
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_30_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  fail,
  guardedRoute,
  handleError,
  ok,
  rateLimit,
  readJson,
} from "@/lib/http";
import { getSession } from "@/lib/session";
import { getVerificationState } from "@/lib/verification";

export const dynamic = "force-dynamic";

const Body = z.object({
  audience: z.string().regex(AUDIENCE_RE).optional(),
});

/**
 * Mints a signed Basic Verified credential for a wallet-free
 * identity (Google / passkey sign-in + fresh human check).
 * Selective disclosure, same Ed25519 pattern as the Verified Human
 * credential (lib/credential.ts): the JWT states only the basic
 * level (`level: "basic"`, `basicVerified: true`,
 * `verifiedHuman: false`), the human-check expiry, and a pairwise
 * pseudonym for one audience. It reveals no wallet (there is
 * none), no handle, no pass id, and no score. Verifiable offline
 * via /.well-known/jwks.json; dead the moment the human check
 * expires (expiry is the earlier of the 30-day credential TTL and
 * the human-check expiry), and revocable by jti.
 *
 * Requires an identity session — a wallet-only session has no
 * identity id and must sign in with Google or a passkey (or link
 * the wallet to an account) first. The fresh verification state
 * is read from the DB at mint time; an expired or revoked human
 * check is refused outright, never minted from a stale state.
 * Linking a wallet later is optional and does not invalidate this
 * credential before its expiry.
 *
 * DUP-A4: minting goes through the shared mintCredential() and the
 * eligibility rule lives in credentialEligibility() (same rule as
 * the human level). Intentional behavior change from the
 * unification: a revoked identity is now refused here too
 * (403 VERIFICATION_REVOKED) — previously only `basicVerified`
 * was checked, so a revoked identity with a fresh human check
 * could still mint a basic credential. The state read stays
 * session-identity-only (no wallet fallback, unlike the human
 * route) — that difference is real.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "basic-credential", limit: RATE_LIMIT_30_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!session.identityId) {
      return fail(
        "Basic Verified needs an account sign-in (Google or passkey). A wallet-only session has no account to attach it to — sign in with Google or a passkey, or link this wallet to your account.",
        401,
        "IDENTITY_REQUIRED",
      );
    }
    if (!(await rateLimit(`basic-credential-identity:${session.identityId}`, RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const { audience } = Body.parse((await readJson(request)) ?? {});
    const state = await getVerificationState(session.identityId).catch(() => null);
    if (!state) return fail("Could not read your verification state. Try again.", 503, "STATE_UNAVAILABLE");
    const ineligible = credentialEligibility(state, "basic");
    if (ineligible) return fail(ineligible.message, ineligible.status, ineligible.code);
    const issued = await mintCredential({
      level: "basic",
      identityId: session.identityId,
      // credentialEligibility("basic") already refused a missing
      // human check above, so this is non-null here.
      humanCheckExpiresAt: state.humanCheckExpiresAt!,
      audience: audience ?? "public",
    });
    return ok(issued, 201);
  } catch (error) {
    return handleError(error);
  }
}
