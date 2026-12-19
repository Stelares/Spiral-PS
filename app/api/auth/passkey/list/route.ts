import { ensurePasskeySchema, hasDatabase, listPasskeys, PasskeyError } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { clientKey, fail, handleError, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Stage 2: generous per-IP bound on a session-gated read.
  const ipRate = await rateLimitInfo(clientKey(request, "auth-passkey-list"), 120, 60_000);
  if (!ipRate.allowed) return rateLimited(ipRate);
  try {
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const passkeys = await listPasskeys(session.address);
    return ok({ passkeys });
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
