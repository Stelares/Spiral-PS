import { z } from "zod";
import { createApiKey, listApiKeys, MAX_ACTIVE_KEYS } from "@/lib/api-keys";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Lists the signed-in owner's API keys (prefixes only, never full keys). */
export async function GET() {
  const session = await getSession().catch(() => null);
  if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
  const keys = await listApiKeys(session.address).catch(() => null);
  if (!keys) return fail("Database not configured", 503, "DB_UNAVAILABLE");
  return ok({ keys });
}

const bodySchema = z.object({
  name: z.string().trim().min(1, "Give the key a name").max(60, "Name is too long"),
});

/** Creates an API key. The full key is returned exactly once, here. */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "api-keys"), 20, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!(await rateLimit(`api-keys-address:${session.address}`, 10, 60_000))) {
      return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    }
    const { name } = bodySchema.parse(await readJson(request));
    const created = await createApiKey(session.address, name);
    if (created === null) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    if (created === "limit") {
      return fail(`You already have ${MAX_ACTIVE_KEYS} active keys. Revoke one first.`, 409, "KEY_LIMIT");
    }
    return ok({ key: created.key, apiKey: created.info }, 201);
  } catch (error) {
    return handleError(error);
  }
}
