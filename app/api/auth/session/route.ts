import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { getPassForAddress, maskAddress, passNeedsRevalidation, passPath } from "@/lib/pass";
import { storedFundingCluster, type FundingClusterSignal } from "@/lib/funding-cluster";
import { explorerLinksFor } from "@/lib/score-transparency";
import { humanityScore, type NetworkSignal } from "@/lib/score";
import { getSession, rotateSessionIfDue } from "@/lib/session";
import { getVerificationStateForSession, sessionVerificationFields } from "@/lib/verification";

export const dynamic = "force-dynamic";

/**
 * Current session + the owner's Spiral Pass for the dashboard.
 * The score is refreshed live across the score networks so the dashboard
 * never shows a stale number, with the per-network breakdown for the owner.
 * A partial read (some RPCs down) never lowers the stored score; when no
 * network answers, the stored score is returned as-is.
 *
 * P2-12: the full wallet address is never returned here — only the
 * masked wallet (the dashboard only ever displayed a masked chip).
 * P1-4: sessions older than the rotation interval are rotated on
 * this call (the dashboard loads it on every visit).
 * P1: the response also carries `verification` — the fresh
 * verification state from the DB (lib/verification.ts). The session
 * JWT carries no verification snapshot; the dashboard branches on
 * this state, never on wallet presence. `pass.isVerified` is the
 * legacy wallet score seal (activity >= 50); the honest seal is
 * `verification.verifiedHuman`.
 */
export async function GET(request: Request) {
  // Stage 2: generous per-IP bound — this route does live RPC score
  // reads, so it must not be callable without limit. The dashboard
  // calls it once per visit; 120/min is far above that.
  const ipRate = await rateLimitInfo(clientKey(request, "auth-session"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const session = await getSession().catch(() => null);
  if (!session) return ok({ session: null });
  await rotateSessionIfDue().catch(() => null);
  const verification = await getVerificationStateForSession(session).catch(() => null);
  const sessionOut = {
    maskedWallet: maskAddress(session.address),
    createdAt: session.createdAt,
    ...(session.identityId ? { identityId: session.identityId } : {}),
    methods: session.methods ?? [],
    ...(verification ? { verification: sessionVerificationFields(verification) } : {}),
  };
  const pass = await getPassForAddress(session.address);
  if (!pass) {
    return ok({
      session: sessionOut,
      pass: null,
    });
  }

  let { score, isVerified } = pass;
  let txCount: number | null = null;
  let breakdown: NetworkSignal[] = [];
  let activeNetworks = 0;
  let breadthPoints = 0;
  let balancePoints = 0;
  let checkedNetworks = 0;
  let totalNetworks = 0;
  let scoreComplete = false;
  let scoreUpdatedAt = pass.scoreUpdatedAt ?? null;
  let fundingCluster: FundingClusterSignal | null = null;
  const live = await humanityScore(session.address).catch(() => null);
  if (live && live.checkedNetworks > 0) {
    txCount = live.txCount;
    breakdown = live.breakdown;
    activeNetworks = live.activeNetworks;
    breadthPoints = live.breadthPoints;
    balancePoints = live.balancePoints;
    checkedNetworks = live.checkedNetworks;
    totalNetworks = live.totalNetworks;
    scoreComplete = live.complete;
    if (
      (live.complete || live.score > score) &&
      (live.score !== score || live.isVerified !== isVerified)
    ) {
      score = live.score;
      isVerified = live.isVerified;
      const db = getDb();
      if (db) {
        await ensureSchema(db).catch(() => null);
        const updated = await db
          .query<{ updated_at: Date }>(
            "UPDATE v2_users SET score = $2, is_verified = $3, updated_at = now() WHERE address = $1 RETURNING updated_at",
            [session.address, score, isVerified],
          )
          .catch(() => null);
        if (updated?.rows[0]) {
          scoreUpdatedAt = new Date(updated.rows[0].updated_at).toISOString();
        }
      }
    }
  }

  const dbForCluster = getDb();
  if (dbForCluster) {
    await ensureSchema(dbForCluster).catch(() => null);
    fundingCluster = await storedFundingCluster(dbForCluster, session.address, score).catch(() => null);
  }

  return ok({
    session: sessionOut,
    pass: {
      id: pass.id,
      handle: pass.handle,
      shortCode: pass.shortCode,
      path: passPath(pass),
      isPublic: pass.isPublic,
      score,
      isVerified,
      txCount,
      breakdown,
      activeNetworks,
      breadthPoints,
      balancePoints,
      checkedNetworks,
      totalNetworks,
      scoreComplete,
      createdAt: pass.createdAt,
      updatedAt: pass.updatedAt ?? null,
      scoreUpdatedAt,
      needsRevalidation: passNeedsRevalidation(scoreUpdatedAt),
      explorerLinks: explorerLinksFor(session.address, breakdown),
      fundingCluster,
    },
  });
}
