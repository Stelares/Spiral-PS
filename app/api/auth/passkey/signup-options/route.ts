import { ensurePasskeyDbReady, PASSKEY_DEFAULT_DISPLAY_NAME, passkeyDisplayNameBodySchema } from "@/lib/passkey-routes";
import { PasskeyError, registrationOptions } from "@/lib/passkey";
import { createIdentity } from "@/lib/auth-identity";
import { getSession } from "@/lib/session";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_10_PER_MIN, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = passkeyDisplayNameBodySchema;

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
 *
 * DUP-R3: the body schema and the ensure-schema preamble are shared
 * with register-options (lib/passkey-routes.ts). The flow stays
 * different: no session here, a fresh identity is minted, and the
 * default display name is "Spiral ID member".
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-signup-options", limit: RATE_LIMIT_10_PER_MIN });
    if (guard) return guard;
    // Already signed in? Register from /auth/account instead — this
    // route is only for creating a NEW identity.
    const session = await getSession().catch(() => null);
    if (session) return fail("You are already signed in", 409, "ALREADY_SIGNED_IN");
    if (!(await ensurePasskeyDbReady())) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const parsed = bodySchema.safeParse(await readJson(request).catch(() => ({})));
    const displayName = parsed.success && parsed.data.displayName ? parsed.data.displayName : PASSKEY_DEFAULT_DISPLAY_NAME;
    const identity = await createIdentity();
    const options = await registrationOptions(identity.id, displayName, request.headers.get("host"));
    return ok({ ...options, identityId: identity.id });
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
