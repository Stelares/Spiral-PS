import { z } from "zod";
import { AUDIENCE_RE, issueCredential } from "@/lib/credential";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";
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
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "credential"), 30, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!(await rateLimit(`credential-address:${session.address}`, 20, 60_000))) {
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
    if (state.revoked && !state.verifiedHuman) {
      return fail(
        "Your verification was revoked. Re-verify to mint a credential.",
        403,
        "VERIFICATION_REVOKED",
      );
    }
    const issued = await issueCredential({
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
