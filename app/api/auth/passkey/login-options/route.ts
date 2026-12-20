import { z } from "zod";
import { authenticationOptions, ensurePasskeySchema, hasDatabase, PasskeyError } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_20_PER_MIN, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ identityId: z.string().min(1).max(128).optional() });

export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-login-options", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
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
