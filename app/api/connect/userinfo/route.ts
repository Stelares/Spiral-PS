import { NextResponse } from "next/server";
import { parseScopes } from "@/lib/connect";
import { userinfoClaims, verifyAccessToken } from "@/lib/connect-server";
import { RATE_LIMIT_300_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/connect/userinfo — OIDC Core §5.3 userinfo endpoint.
 * Bearer access token; returns ONLY the claims the token's scopes
 * grant (sub always; preferred_handle / verified_human /
 * basic_verified / score_band only when granted). Never a wallet
 * address or an exact score.
 */
export async function GET(request: Request) {
  // Stage 1/2: per-IP bound on token verification attempts (JWT
  // verify is cheap, but unbounded guessing loops are not free).
  const ipRate = await rateLimitInfo(clientKey(request, "connect-userinfo"), RATE_LIMIT_300_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "invalid_token", error_description: "A Bearer access token is required" },
      {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Bearer realm="Spiral Connect"',
          "Cache-Control": "no-store",
        },
      },
    );
  }
  let payload;
  try {
    payload = await verifyAccessToken(authorization.slice("Bearer ".length).trim());
  } catch (error) {
    return NextResponse.json(
      { error: "invalid_token", error_description: (error as Error).message },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (typeof payload.sub !== "string") {
    return NextResponse.json(
      { error: "invalid_token", error_description: "Access token has no subject" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const parsed = parseScopes(typeof payload.scope === "string" ? payload.scope : "");
  if (!parsed.ok) {
    return NextResponse.json(
      { error: "invalid_token", error_description: "Access token has no valid scope" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const claims = userinfoClaims(payload.sub, parsed.scopes, {
    verifiedHuman: payload.verified_human === true,
    basicVerified: payload.basic_verified === true,
    scoreBand:
      payload.score_band === "75-100" || payload.score_band === "50-74"
        ? payload.score_band
        : "below-50",
    handle: typeof payload.preferred_handle === "string" ? payload.preferred_handle : null,
    authTime: typeof payload.auth_time === "number" ? payload.auth_time : 0,
  });
  return NextResponse.json(claims, { headers: { "Cache-Control": "no-store" } });
}
