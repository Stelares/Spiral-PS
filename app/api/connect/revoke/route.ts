import { NextResponse } from "next/server";
import { revokeToken } from "@/lib/connect-server";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Token bodies are tiny; anything bigger is junk. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * POST /api/connect/revoke — RFC 7009 token revocation.
 * Accepts an access token (revoked by jti) or a refresh token.
 * Always answers 200, even for unknown tokens — the caller must not
 * learn whether a token existed.
 */
export async function POST(request: Request) {
  // Stage 1/2: per-IP bound (revocation writes a DB row per call)
  // and a body cap before parsing. The endpoint still always
  // answers 200 — the caller must not learn whether a token existed.
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({}, { headers: { "Cache-Control": "no-store" } });
  }
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return NextResponse.json({}, { headers: { "Cache-Control": "no-store" } });
  }
  const ipRate = await rateLimitInfo(clientKey(request, "connect-revoke"), RATE_LIMIT_60_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const contentType = request.headers.get("content-type") ?? "";
  let token: string | null = null;
  try {
    if (contentType.includes("application/json")) {
      const body: unknown = rawBody ? JSON.parse(rawBody) : null;
      if (body && typeof body === "object" && typeof (body as Record<string, unknown>).token === "string") {
        token = (body as Record<string, string>).token;
      }
    } else {
      const value = new URLSearchParams(rawBody).get("token");
      if (typeof value === "string") token = value;
    }
  } catch {
    token = null;
  }
  if (token) {
    await revokeToken(token).catch(() => false);
  }
  return NextResponse.json({}, { headers: { "Cache-Control": "no-store" } });
}
