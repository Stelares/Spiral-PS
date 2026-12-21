import { createHash, randomBytes } from "node:crypto";
import { pairwisePseudonym } from "./credential";
import { hashesEqual } from "./auth-identity";

/**
 * Spiral Connect (Roadmap §3) — dev/test-only OAuth 2.0 / OpenID
 * Connect helpers. Pure functions only; NO production wiring, NO
 * external calls, NO Google provider (that belongs to the integrator
 * — see app/connect/demo and SPIRAL-CONNECT.md). The live
 * authorization-code issuer is DB-backed in lib/connect-server.ts
 * (issueCodeDB / redeemCodeDB); the old in-memory issuer moved to
 * scripts/test-connect.ts (2026-12-21, audit Frente B N1).
 *
 * Design invariants:
 * - Authorization Code flow with PKCE (S256) only. No implicit flow.
 * - Redirect URIs: exact match against a registered allowlist.
 *   Localhost (dev) + spiralid.com subdomains only.
 * - Granular consent scopes; wallet address and exact score are
 *   NEVER claimable — they are not scopes at all.
 * - Pairwise pseudonym per audience (client), reusing the credential
 *   pairwise logic, so clients cannot link the same person.
 * - Authorization codes: the live issuer is DB-backed
 *   (lib/connect-server.ts issueCodeDB, TTL 10 min, single-use,
 *   bound to code_challenge + redirect_uri). The in-memory issuer
 *   that used to live here now lives in scripts/test-connect.ts.
 */

// ---------------------------------------------------------------- scopes

export const CONNECT_SCOPES = ["openid", "profile-minimal", "verified_human", "score_band", "basic_verified"] as const;
export type ConnectScope = (typeof CONNECT_SCOPES)[number];

/** Claims each scope may release. Nothing here is a wallet or exact score.
 *  `basic_verified` (2026-12-18) releases one boolean: whether the
 *  identity currently holds Basic Verified — authenticated account +
 *  fresh human check. It is NOT the Verified Human seal and must
 *  never be read as one; `verified_human` is the only scope that
 *  carries the seal. */
export const SCOPE_CLAIMS: Record<ConnectScope, string[]> = {
  openid: ["sub"],
  "profile-minimal": ["preferred_handle"],
  verified_human: ["verified_human"],
  score_band: ["score_band"],
  basic_verified: ["basic_verified"],
};

/**
 * Parse a space-separated scope request. Unknown scopes are rejected
 * (not silently dropped) so a client cannot smuggle `wallet` or
 * `exact_score` past consent — those strings are simply not scopes.
 */
export function parseScopes(
  input: string,
): { ok: true; scopes: ConnectScope[] } | { ok: false; reason: string } {
  const requested = input.split(/\s+/).filter(Boolean);
  if (requested.length === 0) return { ok: false, reason: "no-scope-requested" };
  const known = new Set<string>(CONNECT_SCOPES);
  const unknown = requested.filter((s) => !known.has(s));
  if (unknown.length > 0) return { ok: false, reason: `unknown-scope:${unknown[0]}` };
  const scopes = [...new Set(requested)] as ConnectScope[];
  if (!scopes.includes("openid")) return { ok: false, reason: "openid-required" };
  return { ok: true, scopes };
}

/**
 * Consent narrowing: the user may approve FEWER scopes than the
 * client requested, never more. `granted` comes from the consent
 * form's checkboxes; the result is always a subset of `requested`
 * and always keeps `openid` (a consent without openid is not a
 * sign-in). Unknown or unrequested scope names are dropped, not
 * honoured — a tampered form cannot widen the grant.
 */
export function narrowScopes(requested: ConnectScope[], granted: string[]): ConnectScope[] {
  const allowed = new Set(requested);
  const narrowed = granted.filter((s): s is ConnectScope => allowed.has(s as ConnectScope));
  const unique = [...new Set(narrowed)] as ConnectScope[];
  if (!unique.includes("openid")) unique.unshift("openid");
  return unique;
}

// ---------------------------------------------------------------- PKCE

export function generateCodeVerifier(): string {
  // 32 random bytes -> 43 base64url chars (RFC 7636 minimum length).
  return randomBytes(32).toString("base64url");
}

export function codeChallengeS256(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function isValidCodeVerifier(value: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(value);
}

// ---------------------------------------------------------------- state / nonce

export function generateState(): string {
  return randomBytes(32).toString("base64url");
}

export function generateNonce(): string {
  return randomBytes(32).toString("base64url");
}

/** 43-char base64url: the exact shape of a PKCE S256 code_challenge —
 *  and, by construction (32 random bytes), of state and nonce too.
 *  One regex for all three, so the shape can never drift apart. */
export const CODE_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidStateOrNonce(value: string): boolean {
  return CODE_CHALLENGE_RE.test(value);
}

/** Constant-time comparison for state/nonce round-trip validation. */
export function statesMatch(expected: string, received: string): boolean {
  return hashesEqual(expected, received);
}

// ---------------------------------------------------------------- redirect allowlist

/**
 * Registered redirect URIs — exact match only. Dev localhost plus the
 * Spiral ID subdomains that will host the callback. Nothing else is
 * ever allowed, including lookalikes (spiralid.com.evil.com), URLs
 * with embedded credentials (spiralid.com@evil.com), or the same host
 * with a different path/query.
 */
export const DEFAULT_CONNECT_REDIRECTS: readonly string[] = [
  "http://localhost:3000/connect/callback",
  "http://localhost:3000/auth/callback",
  "https://app.spiralid.com/connect/callback",
  "https://www.spiralid.com/connect/callback",
] as const;

export function isAllowedRedirectUri(
  uri: string,
  allowlist: readonly string[] = DEFAULT_CONNECT_REDIRECTS,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  // http only for localhost dev; everything else must be https.
  const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol === "http:" && !isLocalhost) return false;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.username || parsed.password) return false;
  // Exact match against a registered URI — no prefix, suffix or
  // subdomain matching. A registered entry must equal the request.
  return allowlist.includes(uri);
}

// ---------------------------------------------------------------- pairwise subject

/** One pseudonym per (pass, client): clients cannot link users. */
export function connectSubject(passId: string, clientId: string): string {
  return pairwisePseudonym(passId, clientId);
}

// ---------------------------------------------------------------- authorization codes (dev, in-memory)
//
// REMOVED (2026-12-21, audit Frente B N1): the in-memory authorization
// code issuer (issueAuthorizationCode / redeemAuthorizationCode /
// exchangeAuthorizationCodeStub, AUTHORIZATION_CODE_TTL_MS) lived here
// next to the DB-backed issuer in lib/connect-server.ts (issueCodeDB /
// redeemCodeDB) — two issuers, one of them only used by
// scripts/test-connect.ts. It now lives in that test file, built on
// the shared pure helpers below (isAllowedRedirectUri,
// CODE_CHALLENGE_RE, isValidCodeVerifier, codeChallengeS256). The live
// path is issueCodeDB/redeemCodeDB only; nothing in production imports
// the in-memory issuer.

// ---------------------------------------------------------------- passkeys / WebAuthn (implemented — see below)

// The stub types from the design era were removed with the old
// passkeyStatus() below: the real WebAuthn shapes live in
// lib/passkey.ts now. This function is the single place that
// describes passkey support, so it must track the implementation.

/**
 * Passkeys/WebAuthn — IMPLEMENTED (lib/passkey.ts + routes
 * app/api/auth/passkey/* + components/PasskeyButtons.tsx).
 * Server-side WebAuthn, no new dependency (ES256/RS256 via
 * node:crypto, vendored CBOR decoder); RP ID derived from the
 * request host; challenges single-use, 5-min TTL, hashed.
 * A passkey is a LOGIN method only — it never proves humanity,
 * never raises the score, never grants the Verified Human seal.
 * (This function used to return "pending-decision" from the stub
 * era; the real implementation superseded it in 2026-12-18.)
 */
export function passkeyStatus(): {
  status: "implemented";
  supported: true;
  note: string;
} {
  return {
    status: "implemented",
    supported: true,
    note: "Passkeys are implemented (lib/passkey.ts): WebAuthn login for a wallet identity, RP ID from the request host, single-use 5-minute challenges. A passkey is a login method only — never proof of humanity, never a score or seal.",
  };
}
