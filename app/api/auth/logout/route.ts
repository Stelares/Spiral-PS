import { clientKey, fail, ok, rateLimitInfo, rateLimited, sameOrigin } from "@/lib/http";
import { clearSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
  // Stage 2: per-IP bound on a session-state-changing call.
  const ipRate = await rateLimitInfo(clientKey(request, "auth-logout"), 60, 60_000);
  if (!ipRate.allowed) return rateLimited(ipRate);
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
