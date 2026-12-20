import { ensurePasskeyDbReady, passkeyDisplayNameBodySchema } from "@/lib/passkey-routes";
import { PasskeyError, registrationOptions } from "@/lib/passkey";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_20_PER_MIN, readJson } from "@/lib/http";
import { maskAddress } from "@/lib/pass";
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
    const parsed = bodySchema.safeParse(await readJson(request).catch(() => ({})));
    const displayName =
      parsed.success && parsed.data.displayName ? parsed.data.displayName : (maskAddress(session.address) ?? identityKey);
    if (!(await ensurePasskeyDbReady())) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const options = await registrationOptions(identityKey, displayName, request.headers.get("host"));
    return ok(options);
  } catch (error) {
    if (error instanceof PasskeyError) return fail(error.message, 400, error.code);
    return handleError(error);
  }
}
