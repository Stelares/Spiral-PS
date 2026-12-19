import { NextResponse } from "next/server";
import { CONNECT_SCOPES } from "@/lib/connect";
import { CONNECT_ISSUER } from "@/lib/connect-server";

export const dynamic = "force-dynamic";

/**
 * GET /.well-known/openid-configuration — OIDC Discovery.
 * Spiral Connect supports the Authorization Code flow with PKCE
 * (S256) only; no implicit or hybrid flows, no Google/Apple.
 */
export async function GET() {
  const issuer = CONNECT_ISSUER;
  return NextResponse.json(
    {
      issuer,
      authorization_endpoint: `${issuer}/api/connect/authorize`,
      token_endpoint: `${issuer}/api/connect/token`,
      userinfo_endpoint: `${issuer}/api/connect/userinfo`,
      jwks_uri: `${issuer}/.well-known/jwks.json`,
      revocation_endpoint: `${issuer}/api/connect/revoke`,
      end_session_endpoint: `${issuer}/api/connect/logout`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: [
        "client_secret_basic",
        "client_secret_post",
        "none",
      ],
      scopes_supported: [...CONNECT_SCOPES],
      claims_supported: [
        "sub",
        "iss",
        "aud",
        "exp",
        "iat",
        "auth_time",
        "nonce",
        "preferred_handle",
        "verified_human",
        "score_band",
      ],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}
