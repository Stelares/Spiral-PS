import { NextResponse } from "next/server";
import { authenticateClient, revokeToken } from "@/lib/connect-server";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_60_PER_MIN, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Token bodies are tiny; anything bigger is junk. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * POST /api/connect/revoke — RFC 7009 token revocation.
 * Accepts an access token (revoked by jti) or a refresh token.
 * Always answers 200 for token outcomes, even for unknown tokens —
 * the caller must not learn whether a token existed.
 *
 * P2-7 (2026-12-28): client authentication (RFC 7009 §2.1). A
 * caller that identifies itself as a client must authenticate
 * (client_secret_basic or client_secret_post); a failed
 * authentication answers 401 invalid_client BEFORE the token is
 * touched, so the 401 leaks nothing about the token. A caller that
 * does not identify itself can still revoke public-client tokens,
 * but a token belonging to a confidential client is refused unless
 * the caller authenticated as that client — the refusal still
 * answers 200 so the endpoint never becomes an oracle for whether
 * a token exists or which client it belongs to. The JWT itself is
 * signature-verified before its jti is honored (lib/connect-server
 * revokeToken); a forged JWT revokes nothing.
 */
export async function POST(request: Request) {
  // Stage 1/2: per-IP bound (revocation writes a DB row per call)
  // and a body cap before parsing. The endpoint still always
  // answers 200 for token outcomes — the caller must not learn
  // whether a token existed.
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
  let clientId: string | null = null;
  let clientSecret: string | null = null;
  try {
    if (contentType.includes("application/json")) {
      const body: unknown = rawBody ? JSON.parse(rawBody) : null;
      if (body && typeof body === "object") {
        const record = body as Record<string, unknown>;
        if (typeof record.token === "string") token = record.token;
        if (typeof record.client_id === "string") clientId = record.client_id;
        if (typeof record.client_secret === "string") clientSecret = record.client_secret;
      }
    } else {
      const form = new URLSearchParams(rawBody);
      token = form.get("token");
      clientId = form.get("client_id");
      clientSecret = form.get("client_secret");
    }
  } catch {
    token = null;
  }
  // Client authentication: Basic header wins over body credentials
  // (same pattern as /api/connect/token).
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Basic ")) {
    try {
      const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator < 0) {
        return NextResponse.json(
          { error: "invalid_client", error_description: "Malformed client credentials" },
          { status: 401, headers: { "Cache-Control": "no-store", "WWW-Authenticate": 'Basic realm="Spiral Connect"' } },
        );
      }
      clientId = decodeURIComponent(decoded.slice(0, separator));
      clientSecret = decodeURIComponent(decoded.slice(separator + 1));
    } catch {
      return NextResponse.json(
        { error: "invalid_client", error_description: "Malformed client credentials" },
        { status: 401, headers: { "Cache-Control": "no-store", "WWW-Authenticate": 'Basic realm="Spiral Connect"' } },
      );
    }
  }
  let authenticatedClientId: string | null = null;
  if (clientId) {
    const client = await authenticateClient({ clientId, secret: clientSecret }).catch(() => null);
    if (!client) {
      return NextResponse.json(
        { error: "invalid_client", error_description: "Client authentication failed" },
        { status: 401, headers: { "Cache-Control": "no-store", "WWW-Authenticate": 'Basic realm="Spiral Connect"' } },
      );
    }
    authenticatedClientId = client.clientId;
  }
  if (token) {
    await revokeToken(token, { clientId: authenticatedClientId }).catch(() => false);
  }
  return NextResponse.json({}, { headers: { "Cache-Control": "no-store" } });
}
