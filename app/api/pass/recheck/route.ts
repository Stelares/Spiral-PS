import { ensureSchema, getDb } from "@/lib/db";
import {
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  fail,
  guardedRoute,
  handleError,
  ok,
  rateLimit,
} from "@/lib/http";
import { observeFundingCluster } from "@/lib/funding-cluster";
import { explorerLinksFor } from "@/lib/score-transparency";
import { humanityScore } from "@/lib/score";
import { getSession } from "@/lib/session";
import { passNeedsRevalidation } from "@/lib/pass";
import { recordTrustShadow, startWalletAgeLookup } from "@/lib/trust-shadow";
import {
  getCurrentHumanCheckEvidence,
  identityIdForWalletAddress,
  recordWalletVerification,
} from "@/lib/verification";

export const dynamic = "force-dynamic";

// Stage 3: recheck does a live multi-network score read; same 30s
// budget as the Discord/Stripe routes.
export const maxDuration = 30;

/**
 * Rechecks the signed-in owner's humanity score on the server across the
 * score networks and stores the fresh result. The client never supplies a
 * score. If no network answers, the stored score is left untouched and a
 * 503 is returned; a partial read never lowers the stored score.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "score-recheck", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!(await rateLimit(`score-recheck-address:${session.address}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    }
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);

    // Trust Engine V2 SHADOW MODE (see lib/trust-shadow.ts): V2 is
    // computed from the same live result and recorded aggregate-only.
    // It never influences `score`, `isVerified`, or the stored pass.
    // The human-check evidence is read here too (2026-12-21): until
    // now no call site passed a check, so every production row
    // recorded human_check_known=false. Best effort — a store
    // failure degrades to no evidence, never to a failed recheck.
    const agePromise = startWalletAgeLookup(session.address);
    const live = await humanityScore(session.address);
    if (live.checkedNetworks === 0) {
      return fail("Could not reach the score networks right now. Try again in a moment.", 503, "RPC_UNAVAILABLE");
    }
    const identityId =
      session.identityId ??
      (await identityIdForWalletAddress(session.address).catch(() => null));
    const humanCheck = identityId
      ? await getCurrentHumanCheckEvidence(identityId).catch(() => null)
      : null;
    // The stored row is read BEFORE the shadow call (behavior-neutral
    // reorder — it was read here before, just after it): its
    // updated_at is the last score-read time the experimental
    // revalidation flag is measured against. Null when no row exists.
    const stored = await db.query<{ score: number; is_verified: boolean; updated_at: Date }>(
      "SELECT score, is_verified, updated_at FROM v2_users WHERE address = $1",
      [session.address],
    );
    await recordTrustShadow(db, live, {
      agePromise,
      humanCheck,
      experimental: true,
      scoreUpdatedAt: stored.rows[0]?.updated_at ?? null,
      // Phase 7 history (shadow only): see /api/auth/verify —
      // without a configured Alchemy key nothing is fetched.
      historyAddress: session.address,
    });

    if (!stored.rows[0]) return fail("Spiral Pass not found — verify first", 404, "NOT_FOUND");
    const storedScore = Number(stored.rows[0].score) || 0;

    // Partial read: keep the best known score instead of punishing the
    // owner for an RPC outage.
    const keepStored = !live.complete && live.score < storedScore;
    const score = keepStored ? storedScore : live.score;
    const isVerified = keepStored ? Boolean(stored.rows[0].is_verified) : live.isVerified;
    let scoreUpdatedAt = new Date(stored.rows[0].updated_at).toISOString();
    if (!keepStored) {
      const { rows } = await db.query<{ updated_at: Date }>(
        "UPDATE v2_users SET score = $2, is_verified = $3, updated_at = now() WHERE address = $1 RETURNING updated_at",
        [session.address, score, isVerified],
      );
      if (rows[0]) scoreUpdatedAt = new Date(rows[0].updated_at).toISOString();
      // P1 — transition marker: this recheck crossed the 90-day
      // revalidation boundary (the score was stale before it). The
      // legacy grandfathering ends here permanently: from now on the
      // new Verified Human bar applies. Best-effort — a store
      // failure must never fail the recheck itself.
      if (passNeedsRevalidation(stored.rows[0].updated_at)) {
        if (identityId) {
          const walletAgeDays = await Promise.race([
            agePromise.catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
          ]);
          await recordWalletVerification(identityId, {
            score,
            ageDays: walletAgeDays,
            revalidatedAfterStale: true,
          }).catch(() => null);
        }
      }
    }
    return ok({
      score,
      isVerified,
      txCount: live.txCount,
      breakdown: live.breakdown,
      activeNetworks: live.activeNetworks,
      breadthPoints: live.breadthPoints,
      balancePoints: live.balancePoints,
      checkedNetworks: live.checkedNetworks,
      totalNetworks: live.totalNetworks,
      scoreComplete: live.complete,
      scoreUpdatedAt,
      // Area 1: the dashboard shows score age/staleness from this —
      // a recheck just refreshed the read, so this is false here
      // unless the stored score was kept (partial read).
      needsRevalidation: keepStored
        ? passNeedsRevalidation(stored.rows[0].updated_at)
        : false,
      explorerLinks: explorerLinksFor(session.address, live.breakdown),
      fundingCluster: await observeFundingCluster(db, session.address, score).catch(() => null),
    });
  } catch (error) {
    return handleError(error);
  }
}
