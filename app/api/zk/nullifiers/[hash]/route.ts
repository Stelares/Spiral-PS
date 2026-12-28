import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_60_PER_MIN, fail, guardedRoute, handleError, ok } from "@/lib/http";

export const dynamic = "force-dynamic";

const NULLIFIER_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Replay-status lookup: has this nullifier hash already been
 * spent (i.e. was a proof verified with it)?
 *
 * GET /api/zk/nullifiers/<nullifier_hash>
 *
 * WHAT THIS REVEALS — thought through, not accidental:
 * - The input IS the lookup key: the nullifier hash is the
 *   public replay key (sha256("spiral-id-zk-nullifier-v1\n" +
 *   nullifier), lib/zk.ts). Anyone who holds a proof already
 *   holds its nullifier and can compute this hash themselves.
 * - The response reveals exactly one bit: spent or not. It does
 *   NOT return the audience the proof was verified for, the
 *   commitment, or any timestamp — a verifier already knows the
 *   audience it expects, and returning the stored audience would
 *   let anyone holding a published proof learn which scope it
 *   was spent at. One bit, nothing else.
 * - The hash is one-way: a "used: true" answer does not reveal
 *   the nullifier preimage, the secret, the wallet, or the
 *   identity behind the proof.
 * - A "used: false" answer is NOT a promise the proof will
 *   verify: the commitment may be unregistered/expired and the
 *   proof itself may be invalid — only POST /api/zk/verify
 *   decides that, atomically.
 *
 * Rate-limited (60/min per IP, guardedRoute) so the endpoint
 * cannot be used to sweep hashes at scale. Read-only GET: no
 * CSRF check (skipOrigin) — a GET changes no state, and
 * third-party verifiers call it from their own backends, like
 * POST /api/zk/verify.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ hash: string }> },
) {
  try {
    const guard = await guardedRoute(request, {
      scope: "zk-nullifier-lookup",
      limit: RATE_LIMIT_60_PER_MIN,
      skipOrigin: true,
    });
    if (guard) return guard;
    const { hash } = await params;
    if (!NULLIFIER_HASH_RE.test(hash)) {
      return fail("Nullifier hash must be 64 lowercase hex characters", 400, "VALIDATION_ERROR");
    }
    const db = getDb();
    if (!db) return fail("Database unavailable", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    const { rows } = await db.query(
      "SELECT 1 FROM v2_zk_nullifiers WHERE nullifier_hash = $1",
      [hash],
    );
    return ok({ used: rows.length > 0 });
  } catch (error) {
    return handleError(error);
  }
}
