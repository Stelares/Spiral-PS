import { z } from "zod";
import { ensurePasskeySchema, hasDatabase, PasskeyError, registrationOptions } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { createIdentity } from "@/lib/auth-identity";
import { getSession } from "@/lib/session";
import { fail, handleError, ok, rateLimit, clientKey, readJson, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ displayName: z.string().min(1).max(64).optional() });

/**
 * Start creating a brand-new Spiral identity with a passkey — no
 * wallet, no session, no email.
 *
 * Before this route existed, passkey registration required a session,
 * so a wallet-less new user could not create an account at all. This
 * mints a fresh, empty identity and binds the WebAuthn challenge to
 * it; POST /api/auth/passkey/signup completes it. An identity minted
 * here but never completed stays empty (no seal, no wallet, no
 * personal data) and costs nothing — the 10/min rate limit bounds
 * mint spam.
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "passkey-signup-options"), 10, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    // Already signed in? Register from /auth/account instead — this
    // route is only for creating a NEW identity.
    const session = await getSession().catch(() => null);
    if (session) return fail("You are already signed in", 409, "ALREADY_SIGNED_IN");
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const parsed = bodySchema.safeParse(await readJson(request).catch(() => ({})));
    const displayName = parsed.success && parsed.data.displayName ? parsed.data.displayName : "Spiral ID member";
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const identity = await createIdentity();
    const options = await registrationOptions(identity.id, displayName, request.headers.get("host"));
    return ok({ ...options, identityId: identity.id });
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
