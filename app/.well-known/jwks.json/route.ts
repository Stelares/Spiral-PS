import { NextResponse } from "next/server";
import { credentialJwks } from "@/lib/credential";

export const dynamic = "force-dynamic";

/**
 * Public keys for verifying signed humanity credentials offline
 * (Ed25519 / EdDSA). Public material only — no secret ever leaves here.
 */
export async function GET() {
  const jwks = await credentialJwks();
  return NextResponse.json(jwks, {
    headers: {
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "CDN-Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
