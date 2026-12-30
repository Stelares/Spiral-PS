import { ensurePasskeySchema, hasDatabase, listPasskeys, PasskeyError } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_120_PER_MIN, clientKey, fail, handleError, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { passkeyOwnerKeys } from "@/lib/passkey-routes";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Stage 2: generous per-IP bound on a session-gated read.
  const ipRate = await rateLimitInfo(clientKey(request, "auth-passkey-list"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  try {
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    // OBS-C1: passkeys are stored under the identity key
    // (`identity_…` when the session carries one — see register),
    // or under the wallet address when a wallet-only session
    // registered them.
    const passkeys = (await Promise.all(passkeyOwnerKeys(session).map((key) => listPasskeys(key)))).flat();
    return ok({ passkeys });
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
