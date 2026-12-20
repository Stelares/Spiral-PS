import { RATE_LIMIT_60_PER_MIN, guardIpLimit, guardOrigin, ok } from "@/lib/http";
import { clearSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = guardOrigin(request);
  if (origin) return origin;
  // Stage 2: per-IP bound on a session-state-changing call.
  const limited = await guardIpLimit(request, "auth-logout", RATE_LIMIT_60_PER_MIN, { withHeaders: true });
  if (limited) return limited;
  await clearSession(new URL(request.url).host);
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
