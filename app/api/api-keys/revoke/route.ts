import { z } from "zod";
import { revokeApiKey } from "@/lib/api-keys";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ id: z.string().min(1).max(80) });

/** Revokes one of the signed-in owner's API keys, effective immediately. */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "api-keys"), 20, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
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
