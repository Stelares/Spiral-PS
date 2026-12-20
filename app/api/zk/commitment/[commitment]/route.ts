import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_120_PER_MIN, clientKey, fail, handleError, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { isFieldElement } from "@/lib/zk";

export const dynamic = "force-dynamic";

/**
 * Public commitment lookup: does this commitment exist and is it
 * unexpired? Commitments are random field elements — there is nothing
 * to enumerate, and a "registered" answer reveals nothing about who
 * registered it.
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
    const db = getDb();
    if (!db) return fail("Database unavailable", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    const { rows } = await db.query(
      "SELECT 1 FROM v2_zk_commitments WHERE commitment = $1 AND expires_at > now()",
      [commitment],
    );
    return ok({ registered: rows.length > 0, commitment });
  } catch (error) {
    return handleError(error);
  }
}
