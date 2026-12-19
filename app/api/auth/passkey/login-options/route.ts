import { z } from "zod";
import { authenticationOptions, ensurePasskeySchema, hasDatabase, PasskeyError } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, handleError, ok, rateLimit, clientKey, readJson, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ identityId: z.string().min(1).max(128).optional() });

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "passkey-login-options"), 20, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const parsed = bodySchema.safeParse(await readJson(request).catch(() => ({})));
    const identityId = parsed.success ? parsed.data.identityId ?? null : null;
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const options = await authenticationOptions(identityId, request.headers.get("host"));
    return ok(options);
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
