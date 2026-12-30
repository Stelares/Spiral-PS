import { ensurePasskeyDbReady, passkeyDisplayNameBodySchema, resolveRegisterDisplayName } from "@/lib/passkey-routes";
import { PasskeyError, registrationOptions } from "@/lib/passkey";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_20_PER_MIN, readJson } from "@/lib/http";
import { requireRecentSignIn } from "@/lib/recent-sign-in";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const bodySchema = passkeyDisplayNameBodySchema;

export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-register-options", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    // Reconciliation: prefer the real identity id; wallet-only
    // sessions keep the legacy wallet-address key.
    const identityKey = session.identityId ?? session.address;
    if (!identityKey) return fail("Sign in first", 401, "UNAUTHORIZED");
    const refused = await requireRecentSignIn(session);
    if (refused) return refused;
    const parsed = bodySchema.safeParse(await readJson(request).catch(() => ({})));
    // N5: the fallback used to be `maskAddress(...) ?? identityKey` —
    // a Google-only session has no wallet address, so the raw 41-char
    // identity id became the passkey's display name. The helper keeps
    // the priority (explicit name, masked wallet, friendly default)
    // and never lets the raw identity id reach `user.name`.
    const displayName = resolveRegisterDisplayName(
      parsed.success ? parsed.data.displayName : undefined,
      session.address,
    );
    if (!(await ensurePasskeyDbReady())) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const options = await registrationOptions(identityKey, displayName, request.headers.get("host"));
    return ok(options);
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
