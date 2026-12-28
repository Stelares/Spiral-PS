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
import {
  ZK_COMMITMENT_TTL_DAYS,
  isFieldElement,
  passHash,
  scoreBandIndex,
} from "@/lib/zk";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({
  commitment: z.string().refine(isFieldElement, "commitment must be a bn128 field element"),
  band: z.number().int().min(1).max(2),
});

/**
 * Registers a ZK commitment for the signed-in owner.
 *
 * The browser generates a random secret and sends ONLY the commitment
 * Poseidon(secret, band) — the server never sees the secret. The server
 * checks the pass's real score band matches the claim, then stores the
 * commitment for 30 days. One live commitment per pass: registering a
 * new one revokes the previous (rotation).
 *
 * P1: the band is derived from the verification state, not the raw
 * score alone. A commitment requires the identity to currently hold
 * the Verified Human state (lib/verification.ts, option A — or the
 * grandfathered legacy seal); a revoked or never-verified identity
 * cannot register one. The band itself (1 = 50–74, 2 = 75–100) still
 * comes from the wallet score, so the proof keeps attesting the
 * score band — but only for identities that hold the seal.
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
    const { commitment, band } = Body.parse((await readJson(request)) ?? {});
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
    if (scoreBandIndex(Number(pass.score)) !== band) {
      return fail("Claimed band does not match your score", 400, "BAND_MISMATCH");
    }
    await ensureSchema(db);
    const ph = passHash(pass.id);
    const expiresAt = new Date(Date.now() + ZK_COMMITMENT_TTL_DAYS * 24 * 60 * 60 * 1000);
    await db.query("DELETE FROM v2_zk_commitments WHERE expires_at <= now()");
    // P2-2: one live commitment per pass, atomically. The old
    // DELETE-then-INSERT (two queries) let two concurrent requests
    // leave two live commitments; the unique index on pass_hash
    // (lib/db.ts) + this upsert make rotation a single statement.
    await db.query(
      `INSERT INTO v2_zk_commitments (commitment, pass_hash, expires_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (pass_hash) DO UPDATE
         SET commitment = EXCLUDED.commitment,
             expires_at = EXCLUDED.expires_at,
             created_at = now()`,
      [commitment, ph, expiresAt],
    );
    return ok({ registered: true, commitment, expiresAt: expiresAt.toISOString() }, 201);
  } catch (error) {
    return handleError(error);
  }
}
