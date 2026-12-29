import { NextResponse } from "next/server";
import { parseScopes } from "@/lib/connect";
import {
  authenticateClient,
  issueTokens,
  redeemCodeDB,
  refreshTokens,
} from "@/lib/connect-server";
import { RATE_LIMIT_WINDOW_1M_MS, clientKey, rateLimit, rateLimitInfo } from "@/lib/http";
import { logAbuse, recordAbuseStrike } from "@/lib/abuse";

export const dynamic = "force-dynamic";

/** Token bodies are small form/JSON params; anything bigger is junk. */
const MAX_BODY_BYTES = 16 * 1024;
/** Brute-force bounds: client secrets, auth codes and refresh tokens
 *  are all high-entropy, so these limits bound burn, not guessing. */
const TOKEN_IP_RATE_LIMIT = 60;
const TOKEN_CLIENT_RATE_LIMIT = 60;

function oauthError(error: string, description: string, status: number, authenticate = false) {
  const headers: Record<string, string> = { "Cache-Control": "no-store", Pragma: "no-cache" };
  if (authenticate) headers["WWW-Authenticate"] = 'Basic realm="Spiral Connect"';
  return NextResponse.json(
    { error, error_description: description },
    { status, headers },
  );
}

/**
 * POST /api/connect/token — RFC 6749 §5 token endpoint.
 *
 * grant_type=authorization_code: code + code_verifier + redirect_uri.
 * grant_type=refresh_token: refresh_token (+ optional narrower scope).
 *
 * Client auth: public clients are PKCE-only; confidential clients
 * authenticate via client_secret_basic or client_secret_post.
 * Errors follow RFC 6749 §5.2: invalid_grant / invalid_client /
 * invalid_request / invalid_scope / unsupported_grant_type.
 */
export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  // Stage 2: bound the body before parsing it (formData has no
  // built-in cap in route handlers).
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return oauthError("invalid_request", "Request body too large", 400);
  }
  // Stage 1/2: per-IP limit before any client authentication work.
  // OAuth-shaped error (this endpoint speaks RFC 6749, not the
  // {success, error} shape), with a Retry-After for backoff.
  const ipRate = await rateLimitInfo(clientKey(request, "connect-token"), TOKEN_IP_RATE_LIMIT, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) {
    const retryAfter = Math.max(1, Math.ceil((ipRate.resetAt - Date.now()) / 1000));
    const res = oauthError("invalid_request", "Too many requests", 429);
    res.headers.set("Retry-After", String(retryAfter));
    res.headers.set("RateLimit-Limit", String(ipRate.limit));
    res.headers.set("RateLimit-Remaining", "0");
    return res;
  }
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return oauthError("invalid_request", "Request body too large", 400);
  }
  const params = new URLSearchParams();
  try {
    if (contentType.includes("application/json")) {
      const body: unknown = rawBody ? JSON.parse(rawBody) : null;
      if (body && typeof body === "object") {
        for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
          if (typeof value === "string") params.set(key, value);
        }
      }
    } else {
      const form = new URLSearchParams(rawBody);
      form.forEach((value, key) => {
        params.set(key, value);
      });
    }
  } catch {
    return oauthError("invalid_request", "Could not parse the request body", 400);
  }

  // Client authentication: Basic header wins over body credentials.
  let clientId = params.get("client_id");
  let clientSecret = params.get("client_secret");
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Basic ")) {
    try {
      const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator >= 0) {
        clientId = decodeURIComponent(decoded.slice(0, separator));
        clientSecret = decodeURIComponent(decoded.slice(separator + 1));
      }
    } catch {
      return oauthError("invalid_client", "Malformed client credentials", 401, true);
    }
  }
  if (!clientId) {
    return oauthError("invalid_client", "client_id is required", 401, true);
  }
  // Stage 1/2: per-client bound as well, so one bad client cannot
  // burn the shared per-IP budget for everyone behind the same NAT.
  if (!(await rateLimit(`connect-token-client:${clientId}`, TOKEN_CLIENT_RATE_LIMIT, RATE_LIMIT_WINDOW_1M_MS))) {
    return oauthError("invalid_client", "Too many requests for this client", 429, true);
  }
  const client = await authenticateClient({ clientId, secret: clientSecret }).catch(() => null);
  if (!client) {
    // Stage 2: repeated bad client auth from one IP escalates 401 -> 429.
    if (await recordAbuseStrike(request, "connect-client")) {
      logAbuse("connect-client", request, "repeated invalid client authentication");
      return oauthError("invalid_client", "Too many failed attempts. Try again later.", 429, true);
    }
    return oauthError("invalid_client", "Client authentication failed", 401, true);
  }

  const grantType = params.get("grant_type");
  if (grantType === "authorization_code") {
    const code = params.get("code");
    const redirectUri = params.get("redirect_uri");
    const codeVerifier = params.get("code_verifier");
    if (!code || !redirectUri || !codeVerifier) {
      return oauthError(
        "invalid_request",
        "code, redirect_uri and code_verifier are required",
        400,
      );
    }
    let grant;
    try {
      grant = await redeemCodeDB(code, { codeVerifier, redirectUri });
    } catch (error) {
      const reason = (error as Error).message;
      if (reason === "redirect-mismatch" || reason === "invalid-verifier") {
        return oauthError("invalid_request", reason, 400);
      }
      return oauthError("invalid_grant", reason, 400);
    }
    if (grant.clientId !== client.clientId) {
      return oauthError("invalid_grant", "code was issued to another client", 400);
    }
    const tokens = await issueTokens({
      subject: grant.subject,
      clientId: grant.clientId,
      scopes: grant.scopes,
      nonce: grant.nonce,
      profile: grant.profile,
      owner: grant.owner,
    });
    return NextResponse.json(tokens, {
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    });
  }

  if (grantType === "refresh_token") {
    const presented = params.get("refresh_token");
    if (!presented) {
      return oauthError("invalid_request", "refresh_token is required", 400);
    }
    const scopeParam = params.get("scope");
    let requestedScopes;
    if (scopeParam !== null) {
      const parsed = parseScopes(scopeParam);
      if (!parsed.ok) {
        return oauthError("invalid_scope", parsed.reason, 400);
      }
      requestedScopes = parsed.scopes;
    }
    try {
      const tokens = await refreshTokens(presented, client.clientId, requestedScopes);
      return NextResponse.json(tokens, {
        headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
      });
    } catch (error) {
      const reason = (error as Error).message;
      if (reason === "invalid_scope") {
        return oauthError("invalid_scope", "requested scope exceeds the granted scope", 400);
      }
      if (reason === "temporarily_unavailable") {
        const res = oauthError("temporarily_unavailable", "Try again with the same refresh token", 503);
        res.headers.set("Retry-After", "5");
        return res;
      }
      return oauthError("invalid_grant", reason, 400);
    }
  }

  return oauthError("unsupported_grant_type", `grant_type ${grantType ?? "(missing)"} is not supported`, 400);
}
