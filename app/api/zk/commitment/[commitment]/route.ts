import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_120_PER_MIN, clientKey, fail, handleError, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { isFieldElement } from "@/lib/zk";
import { resolveVerifyAudience } from "@/lib/zk-audience";
import { findZkCommitment } from "@/lib/zk-registry";

export const dynamic = "force-dynamic";

/**
 * Public commitment lookup: is this commitment registered for
 * `?audience=` (or `?appId=&actionId=`) and unexpired? Commitments are
 * random field elements — there is nothing to enumerate, and the
 * answer reveals nothing about who registered it. Asked without an
 * audience it answers `registered: false` with `audienceRequired`, so
 * a caller that forgets it never accepts a commitment made for
 * somewhere else. Whether the seal still stands, the score band and
 * single use are checked only by POST /api/zk/verify.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ commitment: string }> },
) {
  // Stage 2: per-IP bound — every call is a DB query.
  const ipRate = await rateLimitInfo(clientKey(request, "zk-commitment-lookup"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  try {
    const { commitment } = await params;
    if (!isFieldElement(commitment)) return fail("Invalid commitment", 400, "VALIDATION_ERROR");
    const query = new URL(request.url).searchParams;
    const scope = {
      audience: query.get("audience") ?? undefined,
      appId: query.get("appId") ?? undefined,
      actionId: query.get("actionId") ?? undefined,
    };
    let audience: string | null = null;
    if (Object.values(scope).some((value) => value !== undefined)) {
      try {
        ({ audience } = resolveVerifyAudience(scope));
      } catch (error) {
        return fail((error as Error).message, 400, "VALIDATION_ERROR");
      }
    }
    const db = getDb();
    if (!db) return fail("Database unavailable", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    const row = await findZkCommitment(db, commitment);
    const registered = row !== null && (row.audience === null || row.audience === audience);
    const audienceRequired = row !== null && !registered && audience === null;
    return ok({ registered, commitment, ...(audienceRequired ? { audienceRequired } : {}) });
  } catch (error) {
    return handleError(error);
  }
}
