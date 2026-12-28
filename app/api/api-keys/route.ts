import { z } from "zod";
import { createApiKey, listApiKeys, MAX_ACTIVE_KEYS } from "@/lib/api-keys";
import {
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_120_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  fail,
  guardIpLimit,
  guardedRoute,
  handleError,
  ok,
  rateLimit,
  readJson,
} from "@/lib/http";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Lists the signed-in owner's API keys (prefixes only, never full keys). */
export async function GET(request: Request) {
  // Area 5: session-read GET, 120/min per IP — same budget as
  // /api/auth/me, /api/auth/session and /api/auth/passkey/list.
  const limited = await guardIpLimit(request, "api-keys-list", RATE_LIMIT_120_PER_MIN, { withHeaders: true });
  if (limited) return limited;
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
    const guard = await guardedRoute(request, { scope: "api-keys", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    if (!(await rateLimit(`api-keys-address:${session.address}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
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
