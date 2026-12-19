import { z } from "zod";
import { ensurePasskeySchema, hasDatabase, PasskeyError, registrationOptions } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, handleError, ok, rateLimit, clientKey, readJson, sameOrigin } from "@/lib/http";
import { maskAddress } from "@/lib/pass";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ displayName: z.string().min(1).max(64).optional() });

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "passkey-register-options"), 20, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    // Reconciliation: prefer the real identity id; wallet-only
    // sessions keep the legacy wallet-address key.
    const identityKey = session.identityId ?? session.address;
    if (!identityKey) return fail("Sign in first", 401, "UNAUTHORIZED");
    const parsed = bodySchema.safeParse(await readJson(request).catch(() => ({})));
    const displayName =
      parsed.success && parsed.data.displayName ? parsed.data.displayName : (maskAddress(session.address) ?? identityKey);
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const options = await registrationOptions(identityKey, displayName, request.headers.get("host"));
    return ok(options);
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
