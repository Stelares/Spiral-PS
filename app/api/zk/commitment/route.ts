import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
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
import { isFieldElement } from "@/lib/zk";
import { ACTION_ID_RE, APP_ID_RE, PLAIN_AUDIENCE_RE, resolveVerifyAudience } from "@/lib/zk-audience";
import { hasSpentAudience, readZkOwner, registerZkCommitment } from "@/lib/zk-registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({
  commitment: z.string().refine(isFieldElement, "commitment must be a bn128 field element"),
  audience: z.string().regex(PLAIN_AUDIENCE_RE).optional(),
  appId: z.string().regex(APP_ID_RE).optional(),
  actionId: z.string().regex(ACTION_ID_RE).optional(),
});

/**
 * Registers a ZK commitment for the signed-in owner and ONE audience
 * (`audience`, or `appId` + `actionId`).
 *
 * The browser generates a random secret and sends ONLY the commitment
 * Poseidon(secret, band) — the server never sees the secret, so it
 * cannot tell which band is inside. It does not have to: verification
 * reads the band from the pass itself (lib/zk-registry.ts). Stored for
 * 30 days; one live commitment per pass and audience, and registering
 * again for that audience replaces it. Use a fresh secret for each
 * audience: a commitment is public, so reusing one links the two.
 *
 * P1: a commitment requires the identity to currently hold the
 * Verified Human state (lib/verification.ts, option A — or the
 * grandfathered legacy seal); a revoked or never-verified identity
 * cannot register one.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "zk-commitment", limit: RATE_LIMIT_30_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!(await rateLimit(`zk-commitment-address:${session.address}`, RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    }
    const { commitment, ...scope } = Body.parse((await readJson(request)) ?? {});
    let audience: string;
    try {
      ({ audience } = resolveVerifyAudience(scope));
    } catch (error) {
      return fail((error as Error).message, 400, "VALIDATION_ERROR");
    }
    const db = getDb();
    if (!db) return fail("Database unavailable", 503, "DB_UNAVAILABLE");
    const pass = await getPassForAddress(session.address);
    if (!pass) return fail("Spiral Pass not found — verify first", 404, "NOT_FOUND");
    // P1: the band is derived from the verification state, not the
    // raw score alone. A revoked identity whose seal dropped (or a
    // never-verified identity) cannot register a commitment, even
    // with a 50+ score. A revocation of a non-wallet method that
    // leaves `verifiedHuman` standing does NOT block here — same
    // rule as credential minting (OBS-C2).
    const identityId =
      session.identityId ??
      (await identityIdForWalletAddress(session.address).catch(() => null));
    const state = identityId
      ? await getVerificationState(identityId).catch(() => null)
      : await getVerificationStateForWalletAddress(session.address).catch(() => null);
    if (!state) return fail("Could not read your verification state. Try again.", 503, "STATE_UNAVAILABLE");
    if (state.revoked && !state.verifiedHuman) {
      return fail(
        "Your verification was revoked. Re-verify to register a ZK commitment.",
        403,
        "VERIFICATION_REVOKED",
      );
    }
    if (!state.verifiedHuman) {
      return fail(
        "Zero-knowledge proofs need the Verified Human seal: score 50 or more, a fresh human check, and a wallet active 90 days or more.",
        403,
        "NOT_VERIFIED_HUMAN",
      );
    }
    await ensureSchema(db);
    const owner = await readZkOwner(db, pass.id);
    if (!owner || owner.band < 1) {
      return fail("This pass needs a score of 50 or more to register a ZK commitment.", 403, "NOT_VERIFIED_HUMAN");
    }
    if (await hasSpentAudience(db, owner, audience)) {
      return fail("You already used a proof for this audience", 409, "AUDIENCE_ALREADY_USED");
    }
    const { expiresAt } = await registerZkCommitment(db, { commitment, passId: pass.id, audience });
    return ok({ registered: true, commitment, audience, expiresAt: expiresAt.toISOString() }, 201);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      return fail("This commitment is already registered. Create a new one.", 409, "COMMITMENT_TAKEN");
    }
    return handleError(error);
  }
}
