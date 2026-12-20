import { z } from "zod";
import { revokeApiKey } from "@/lib/api-keys";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_20_PER_MIN, readJson } from "@/lib/http";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ id: z.string().min(1).max(80) });

/** Revokes one of the signed-in owner's API keys, effective immediately. */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "api-keys", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    const { id } = bodySchema.parse(await readJson(request));
    const revoked = await revokeApiKey(session.address, id);
    if (revoked === null) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    if (!revoked) return fail("API key not found", 404, "NOT_FOUND");
    return ok({ revoked: true });
  } catch (error) {
    return handleError(error);
  }
}
