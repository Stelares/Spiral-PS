// SPDX-License-Identifier: Apache-2.0
import { createRemoteJWKSet, customFetch, jwtVerify, type JWTPayload } from "jose";
import type { VerifiedCredential } from "./types";

/**
 * Offline credential verification — no API call, no tracking.
 *
 * A Spiral ID credential is an Ed25519-signed JWT stating only
 * verifiedHuman, a coarse score band, expiry, and a pairwise
 * pseudonym for one audience. Verifiers check the signature against
 * the public JWKS at /.well-known/jwks.json — the issuer never learns
 * where a credential is presented.
 *
 *  const cred = await verifyCredentialOffline(token, "my-community");
 *  if (cred.verifiedHuman) { ... }
 */

export const CREDENTIAL_ISSUER = "https://www.spiralid.com";
export const DEFAULT_JWKS_URL = `${CREDENTIAL_ISSUER}/.well-known/jwks.json`;

export interface VerifyCredentialOptions {
  jwksUrl?: string;
  /** Injectable for tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

const SCORE_BANDS = ["below-50", "50-74", "75-100"] as const;

/**
 * Verifies a credential JWT offline against the JWKS. Throws on an
 * invalid signature, wrong issuer/audience, expiry, or a malformed
 * payload. Never accepts a credential whose claims are missing —
 * an absent verifiedHuman is not a pass.
 */
export async function verifyCredentialOffline(
  token: string,
  audience: string,
  options: VerifyCredentialOptions = {},
): Promise<VerifiedCredential> {
  const jwksUrl = options.jwksUrl ?? DEFAULT_JWKS_URL;
  const fetcher = options.fetch ?? fetch;
  // jose v6 takes the custom fetch under the `customFetch` symbol,
  // not a plain `fetch` option — a plain key is silently ignored and
  // the real network would be used instead.
  const jwks = createRemoteJWKSet(new URL(jwksUrl), { [customFetch]: fetcher as never });
  const { payload } = await jwtVerify(token, jwks, {
    issuer: CREDENTIAL_ISSUER,
    audience,
    algorithms: ["EdDSA"],
  });
  const claims = payload as JWTPayload & {
    verifiedHuman?: unknown;
    scoreBand?: unknown;
  };
  if (typeof claims.verifiedHuman !== "boolean") {
    throw new Error("Credential is missing the verifiedHuman claim");
  }
  if (typeof claims.scoreBand !== "string" || !(SCORE_BANDS as readonly string[]).includes(claims.scoreBand)) {
    throw new Error("Credential has an invalid scoreBand claim");
  }
  if (typeof claims.sub !== "string" || !claims.sub) {
    throw new Error("Credential is missing the subject (pseudonym) claim");
  }
  if (typeof claims.exp !== "number") {
    throw new Error("Credential is missing expiry");
  }
  return {
    verifiedHuman: claims.verifiedHuman,
    scoreBand: claims.scoreBand as VerifiedCredential["scoreBand"],
    subject: claims.sub,
    audience,
    issuer: CREDENTIAL_ISSUER,
    expiresAt: new Date(claims.exp * 1000),
  };
}
