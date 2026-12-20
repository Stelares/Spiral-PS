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
import { getPassForAddress } from "@/lib/pass";
import { getSession } from "@/lib/session";
import {
  getVerificationState,
  getVerificationStateForWalletAddress,
  identityIdForWalletAddress,
} from "@/lib/verification";

export const dynamic = "force-dynamic";

const Body = z.object({
  audience: z.string().regex(AUDIENCE_RE).optional(),
});

/**
 * Mints a signed humanity credential for the signed-in owner: selective
 * disclosure (verifiedHuman + coarse score band + pairwise pseudonym
 * for one audience), verifiable offline via /.well-known/jwks.json.
 * Not a zero-knowledge proof — see lib/credential.ts and SECURITY.md.
 *
 * P1: `verifiedHuman` is minted ONLY when the identity currently
 * holds the Verified Human state in the DB (lib/verification.ts,
 * option A — or the grandfathered legacy seal). A revoked identity
 * is refused outright (403 VERIFICATION_REVOKED): minting must not
 * resurrect a seal that was revoked. The score band still comes from
 * the wallet score — the band is coarse activity evidence, while
 * `verifiedHuman` is the seal decision.
 *
 * DUP-A4: minting goes through the shared mintCredential() and the
 * eligibility rule lives in credentialEligibility() (same rule as
 * the basic level). The state read keeps its own fallback here
 * (identityId ?? identityIdForWalletAddress) — the basic route
 * reads by session identity id only, and that difference is real.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "credential", limit: RATE_LIMIT_30_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!(await rateLimit(`credential-address:${session.address}`, RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    }
    const { audience } = Body.parse((await readJson(request)) ?? {});
    const pass = await getPassForAddress(session.address);
    if (!pass) return fail("Spiral Pass not found — verify first", 404, "NOT_FOUND");
    // Fresh verification state, read from the DB — never the session
    // (the JWT carries no verification snapshot).
    const identityId =
      session.identityId ??
      (await identityIdForWalletAddress(session.address).catch(() => null));
    const state = identityId
      ? await getVerificationState(identityId).catch(() => null)
      : await getVerificationStateForWalletAddress(session.address).catch(() => null);
    if (!state) return fail("Could not read your verification state. Try again.", 503, "STATE_UNAVAILABLE");
    const ineligible = credentialEligibility(state, "human");
    if (ineligible) return fail(ineligible.message, ineligible.status, ineligible.code);
    const issued = await mintCredential({
      level: "human",
      passId: pass.id,
      score: pass.score,
      isVerified: state.verifiedHuman,
      audience: audience ?? "public",
    });
    return ok(issued, 201);
  } catch (error) {
    return handleError(error);
  }
}
