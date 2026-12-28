import { RATE_LIMIT_60_PER_MIN, fail, guardIpLimit, guardOrigin, ok } from "@/lib/http";
import { clearSession, isRevocationRequired } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = guardOrigin(request);
  if (origin) return origin;
  // Stage 2: per-IP bound on a session-state-changing call.
  const limited = await guardIpLimit(request, "auth-logout", RATE_LIMIT_60_PER_MIN, { withHeaders: true });
  if (limited) return limited;
  const host = new URL(request.url).host;
  // P1-4 (2026-12-28): logout must not silently report success when
  // the server-side revocation did nothing. The cookie is cleared
  // either way (this browser is signed out), but when revocation was
  // required and failed the token may still be usable from elsewhere
  // until it expires — answer 503 instead of { signedOut: true }.
  const revoked = await clearSession(host).catch(() => false);
  if (!revoked && isRevocationRequired()) {
    const response = fail(
      "Signed out on this device, but the session could not be revoked server-side — it stays valid until it expires. Try again.",
      503,
      "REVOKE_UNAVAILABLE",
    );
    // The host-only cookie variant is cleared even on this path.
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.headers.append(
      "Set-Cookie",
      `spiral-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
    );
    return response;
  }
  const response = ok({ signedOut: true });
  // clearSession clears the ".spiralid.com" cookie. A session created
  // before the app subdomain existed is a host-only cookie on the
  // current host, which that clear does not remove — clear it too, so
  // logout works for sessions issued either way.
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append(
    "Set-Cookie",
    `spiral-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
  );
  return response;
}
