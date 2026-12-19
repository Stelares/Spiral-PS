import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { pairwisePseudonym } from "./credential";

/**
 * Spiral Connect (Roadmap §3) — dev/test-only OAuth 2.0 / OpenID
 * Connect helpers. Pure functions + an in-memory store; NO production
 * wiring, NO external calls, NO Google/Apple providers (those belong
 * to the integrator — see app/connect/demo and SPIRAL-CONNECT.md).
 *
 * Design invariants:
 * - Authorization Code flow with PKCE (S256) only. No implicit flow.
 * - Redirect URIs: exact match against a registered allowlist.
 *   Localhost (dev) + spiralid.com subdomains only.
 * - Granular consent scopes; wallet address and exact score are
 *   NEVER claimable — they are not scopes at all.
 * - Pairwise pseudonym per audience (client), reusing the credential
 *   pairwise logic, so clients cannot link the same person.
 * - Authorization codes: in-memory, TTL 10 min, single-use, bound to
 *   code_challenge + redirect_uri. Revocation list is in-memory here;
 *   production needs a DB table (design in SPIRAL-CONNECT.md).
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

export function isValidStateOrNonce(value: string): boolean {
  return /^[A-Za-z0-9\-_]{43}$/.test(value);
}

/** Constant-time comparison for state/nonce round-trip validation. */
export function statesMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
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

export const AUTHORIZATION_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface AuthorizationCodeGrant {
  code: string;
  clientId: string;
  redirectUri: string;
  scopes: ConnectScope[];
  subject: string;
  codeChallenge: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

const codeStore = new Map<string, AuthorizationCodeGrant>();

/** In-memory revocation list (dev only): "subject\nclientId" entries. */
const revokedAuthorizations = new Set<string>();

export function revokeAuthorization(subject: string, clientId: string): void {
  revokedAuthorizations.add(`${subject}\n${clientId}`);
}

export function isAuthorizationRevoked(subject: string, clientId: string): boolean {
  return revokedAuthorizations.has(`${subject}\n${clientId}`);
}

/** Dev-only test hook: clear the in-memory code store + revocations. */
export function __clearConnectStoresForTests(): void {
  codeStore.clear();
  revokedAuthorizations.clear();
}

export function issueAuthorizationCode(input: {
  clientId: string;
  redirectUri: string;
  scopes: ConnectScope[];
  subject: string;
  codeChallenge: string;
  nowMs?: number;
}): AuthorizationCodeGrant {
  if (!isAllowedRedirectUri(input.redirectUri)) {
    throw new Error("redirect_uri not registered");
  }
  if (!/^[A-Za-z0-9\-_]{43}$/.test(input.codeChallenge)) {
    throw new Error("invalid code_challenge");
  }
  const nowMs = input.nowMs ?? Date.now();
  const grant: AuthorizationCodeGrant = {
    code: randomBytes(32).toString("base64url"),
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    scopes: input.scopes,
    subject: input.subject,
    codeChallenge: input.codeChallenge,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + AUTHORIZATION_CODE_TTL_MS,
  };
  codeStore.set(grant.code, grant);
  return grant;
}

/**
 * Single-use redemption. The code is deleted BEFORE any validation
 * outcome is returned, so a replayed code never verifies twice.
 * Validates expiry, redirect_uri binding, PKCE verifier and the
 * revocation list. Throws with a short reason on any failure.
 */
export function redeemAuthorizationCode(
  code: string,
  input: { codeVerifier: string; redirectUri: string; nowMs?: number },
): Omit<AuthorizationCodeGrant, "code" | "codeChallenge"> {
  const grant = codeStore.get(code);
  codeStore.delete(code);
  if (!grant) throw new Error("unknown-or-reused-code");
  const nowMs = input.nowMs ?? Date.now();
  if (nowMs > grant.expiresAtMs) throw new Error("code-expired");
  if (input.redirectUri !== grant.redirectUri) throw new Error("redirect-mismatch");
  if (!isValidCodeVerifier(input.codeVerifier)) throw new Error("invalid-verifier");
  if (codeChallengeS256(input.codeVerifier) !== grant.codeChallenge) {
    throw new Error("pkce-mismatch");
  }
  if (isAuthorizationRevoked(grant.subject, grant.clientId)) {
    throw new Error("authorization-revoked");
  }
  const { code: _code, codeChallenge: _challenge, ...rest } = grant;
  void _code;
  void _challenge;
  return rest;
}

/**
 * Token-exchange stub (dev only). Deliberately issues NO token: the
 * real token endpoint needs a DB-backed code store, a signing key and
 * a client registry, none of which exist yet. Callers get the
 * validated grant plus an explicit stub marker.
 */
export function exchangeAuthorizationCodeStub(
  code: string,
  input: { codeVerifier: string; redirectUri: string; nowMs?: number },
): { stub: true; tokenIssued: false; grant: Omit<AuthorizationCodeGrant, "code" | "codeChallenge">; note: string } {
  const grant = redeemAuthorizationCode(code, input);
  return {
    stub: true,
    tokenIssued: false,
    grant,
    note: "Dev stub: code redeemed and consumed, but no access/ID token is issued until the production token endpoint exists.",
  };
}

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
