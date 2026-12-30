/**
 * Spiral Connect checks (local, dev/test only):
 * - PKCE S256 (RFC 7636 test vector), verifier/state/nonce rules.
 * - Redirect allowlist: exact match only; lookalikes rejected.
 * - Scopes: granular, openid required, wallet/exact score unclaimable.
 * - Pairwise pseudonym: stable per client, unlinkable across clients.
 * - Authorization codes: TTL 10 min, single-use, PKCE + redirect
 *   binding, revocation list; token exchange is a stub (no token).
 * - Consent narrowing: the grant is a subset of the request.
 * - Passkeys: implemented (lib/passkey.ts), login only.
 * Run: bun scripts/test-connect.ts
 *
 * The in-memory authorization-code issuer below used to live in
 * lib/connect.ts next to the DB-backed live issuer
 * (lib/connect-server.ts issueCodeDB/redeemCodeDB) — two issuers,
 * one of them only used here. It moved into this test file
 * (2026-12-21, audit Frente B N1) and is built on the same shared
 * validation the live path uses (isAllowedRedirectUri,
 * CODE_CHALLENGE_RE, isValidCodeVerifier, codeChallengeS256).
 */
export {};
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";

import { randomBytes } from "node:crypto";

const {
  CONNECT_SCOPES,
  parseScopes,
  SCOPE_CLAIMS,
  generateCodeVerifier,
  codeChallengeS256,
  isValidCodeVerifier,
  generateState,
  generateNonce,
  isValidStateOrNonce,
  statesMatch,
  isAllowedRedirectUri,
  DEFAULT_CONNECT_REDIRECTS,
  CODE_CHALLENGE_RE,
  connectSubject,
  narrowScopes,
  passkeyStatus,
} = await import("../lib/connect");

// --- in-memory authorization-code issuer (test-only) ---
// Same validation as the live path: registered redirect_uri,
// 43-char base64url code_challenge, 10-min TTL, single-use,
// PKCE + redirect binding, revocation list.

const AUTHORIZATION_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface AuthorizationCodeGrant {
  code: string;
  clientId: string;
  redirectUri: string;
  scopes: (typeof CONNECT_SCOPES)[number][];
  subject: string;
  codeChallenge: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

const codeStore = new Map<string, AuthorizationCodeGrant>();

/** In-memory revocation list (test only): "subject\nclientId" entries. */
const revokedAuthorizations = new Set<string>();

function revokeAuthorization(subject: string, clientId: string): void {
  revokedAuthorizations.add(`${subject}\n${clientId}`);
}

function isAuthorizationRevoked(subject: string, clientId: string): boolean {
  return revokedAuthorizations.has(`${subject}\n${clientId}`);
}

/** Test hook: clear the in-memory code store + revocations. */
function __clearConnectStoresForTests(): void {
  codeStore.clear();
  revokedAuthorizations.clear();
}

function issueAuthorizationCode(input: {
  clientId: string;
  redirectUri: string;
  scopes: (typeof CONNECT_SCOPES)[number][];
  subject: string;
  codeChallenge: string;
  nowMs?: number;
}): AuthorizationCodeGrant {
  if (!isAllowedRedirectUri(input.redirectUri)) {
    throw new Error("redirect_uri not registered");
  }
  if (!CODE_CHALLENGE_RE.test(input.codeChallenge)) {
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
function redeemAuthorizationCode(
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
 * Token-exchange stub (test only). Deliberately issues NO token: the
 * real token endpoint is the DB-backed one in lib/connect-server.ts.
 * Callers get the validated grant plus an explicit stub marker.
 */
function exchangeAuthorizationCodeStub(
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

let passed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}
function expectThrow(name: string, fn: () => unknown, want: string) {
  try {
    fn();
    check(name, false, "did not throw");
  } catch (error) {
    check(name, (error as Error).message.includes(want), (error as Error).message);
  }
}

// --- PKCE ---
check(
  "rfc7636 s256 vector",
  codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") === "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
);
const verifier = generateCodeVerifier();
check("generated verifier is 43 chars and valid", verifier.length === 43 && isValidCodeVerifier(verifier));
check("short verifier rejected", !isValidCodeVerifier("abc"));
check("verifier with space rejected", !isValidCodeVerifier(`${verifier} `));
check("challenge is deterministic", codeChallengeS256(verifier) === codeChallengeS256(verifier));

// --- state / nonce ---
const state = generateState();
const nonce = generateNonce();
check("state/nonce are 43-char base64url", isValidStateOrNonce(state) && isValidStateOrNonce(nonce));
check("state round-trip matches", statesMatch(state, state));
check("state mismatch detected", !statesMatch(state, nonce));
// Flip the last character to a different base64url value. Replacing it
// with "A" is a no-op when generateState() already ends in "A" (about
// 1 in 16 states, because 32 random bytes leave a 4-bit tail).
const tamperedState = `${state.slice(0, -1)}${state.endsWith("A") ? "Q" : "A"}`;
check("state tamper detected", tamperedState !== state && !statesMatch(state, tamperedState));

// --- redirect allowlist: exact match only ---
check("localhost callback allowed", isAllowedRedirectUri("http://localhost:3000/connect/callback"));
check("app subdomain callback allowed", isAllowedRedirectUri("https://app.spiralid.com/connect/callback"));
check("www callback allowed", isAllowedRedirectUri("https://www.spiralid.com/connect/callback"));
check("lookalike suffix domain rejected", !isAllowedRedirectUri("https://www.spiralid.com.evil.com/connect/callback"));
check("userinfo trick rejected", !isAllowedRedirectUri("https://www.spiralid.com@evil.com/connect/callback"));
check("http non-localhost rejected", !isAllowedRedirectUri("http://app.spiralid.com/connect/callback"));
check("different path rejected", !isAllowedRedirectUri("https://app.spiralid.com/connect/callback/extra"));
check("query appended rejected (not exact)", !isAllowedRedirectUri("https://app.spiralid.com/connect/callback?x=1"));
check("unregistered subdomain rejected", !isAllowedRedirectUri("https://evil.spiralid.com/connect/callback"));
check("bare domain rejected", !isAllowedRedirectUri("https://spiralid.com/connect/callback"));
check("garbage rejected", !isAllowedRedirectUri("not-a-url"));
check("allowlist is localhost + spiralid subdomains only", DEFAULT_CONNECT_REDIRECTS.length === 4);

// --- scopes ---
const scopes = parseScopes("openid verified_human score_band");
check("valid scopes parse", scopes.ok === true && scopes.ok && scopes.scopes.length === 3, JSON.stringify(scopes));
check("openid alone parses", parseScopes("openid").ok === true);
check("missing openid rejected", parseScopes("verified_human").ok === false);
check("empty scope rejected", parseScopes("").ok === false);
check("wallet scope rejected", parseScopes("openid wallet").ok === false);
check("exact_score scope rejected", parseScopes("openid exact_score").ok === false);
check("unknown scope rejected", parseScopes("openid admin").ok === false);
check("duplicate scopes deduped", parseScopes("openid openid").ok === true);
check(
  "no scope releases wallet or exact score",
  Object.values(SCOPE_CLAIMS).flat().every((c) => c !== "wallet" && c !== "exact_score" && !c.includes("address")),
);
check("connect scopes are the five documented ones", JSON.stringify(CONNECT_SCOPES) === JSON.stringify(["openid", "profile-minimal", "verified_human", "score_band", "basic_verified"]));
check("basic_verified scope parses", parseScopes("openid basic_verified").ok === true);
check("basic_verified releases only the basic_verified claim", JSON.stringify(SCOPE_CLAIMS.basic_verified) === JSON.stringify(["basic_verified"]));

// --- pairwise pseudonym (reuses credential logic) ---
const passId = "spiral_0123456789abcdef0123456789abcdef";
check("subject stable per client", connectSubject(passId, "client-a") === connectSubject(passId, "client-a"));
check("subject differs across clients", connectSubject(passId, "client-a") !== connectSubject(passId, "client-b"));
check("subject never contains pass id", !connectSubject(passId, "client-a").includes(passId));

// --- authorization codes ---
check("code ttl is 10 minutes", AUTHORIZATION_CODE_TTL_MS === 10 * 60 * 1000);
__clearConnectStoresForTests();
const subject = connectSubject(passId, "demo-connect-client");
const grant = issueAuthorizationCode({
  clientId: "demo-connect-client",
  redirectUri: "http://localhost:3000/connect/callback",
  scopes: ["openid", "verified_human"],
  subject,
  codeChallenge: codeChallengeS256(verifier),
});
check("code issued with 10-min expiry", grant.expiresAtMs - grant.issuedAtMs === AUTHORIZATION_CODE_TTL_MS);
const redeemed = redeemAuthorizationCode(grant.code, {
  codeVerifier: verifier,
  redirectUri: "http://localhost:3000/connect/callback",
});
check("code redeems with correct verifier + redirect", redeemed.subject === subject && redeemed.clientId === "demo-connect-client");
expectThrow("replay of redeemed code rejected", () =>
  redeemAuthorizationCode(grant.code, { codeVerifier: verifier, redirectUri: "http://localhost:3000/connect/callback" }),
  "unknown-or-reused-code");

const wrongVerifierGrant = issueAuthorizationCode({
  clientId: "demo-connect-client",
  redirectUri: "http://localhost:3000/connect/callback",
  scopes: ["openid"],
  subject,
  codeChallenge: codeChallengeS256(verifier),
});
expectThrow("wrong pkce verifier rejected", () =>
  redeemAuthorizationCode(wrongVerifierGrant.code, {
    codeVerifier: generateCodeVerifier(),
    redirectUri: "http://localhost:3000/connect/callback",
  }),
  "pkce-mismatch");

const wrongRedirectGrant = issueAuthorizationCode({
  clientId: "demo-connect-client",
  redirectUri: "http://localhost:3000/connect/callback",
  scopes: ["openid"],
  subject,
  codeChallenge: codeChallengeS256(verifier),
});
expectThrow("redirect mismatch rejected", () =>
  redeemAuthorizationCode(wrongRedirectGrant.code, {
    codeVerifier: verifier,
    redirectUri: "https://app.spiralid.com/connect/callback",
  }),
  "redirect-mismatch");

const expiredGrant = issueAuthorizationCode({
  clientId: "demo-connect-client",
  redirectUri: "http://localhost:3000/connect/callback",
  scopes: ["openid"],
  subject,
  codeChallenge: codeChallengeS256(verifier),
  nowMs: 1_000_000,
});
expectThrow("expired code rejected", () =>
  redeemAuthorizationCode(expiredGrant.code, {
    codeVerifier: verifier,
    redirectUri: "http://localhost:3000/connect/callback",
    nowMs: 1_000_000 + AUTHORIZATION_CODE_TTL_MS + 1,
  }),
  "code-expired");

expectThrow("unregistered redirect refused at issue", () =>
  issueAuthorizationCode({
    clientId: "demo-connect-client",
    redirectUri: "https://evil.com/callback",
    scopes: ["openid"],
    subject,
    codeChallenge: codeChallengeS256(verifier),
  }),
  "redirect_uri not registered");

// Revocation: redeem after revoke must fail.
revokeAuthorization(subject, "demo-connect-client");
check("revocation list records the grant", isAuthorizationRevoked(subject, "demo-connect-client") === true);
check("other client not revoked", isAuthorizationRevoked(subject, "other-client") === false);
const revokedGrant = issueAuthorizationCode({
  clientId: "demo-connect-client",
  redirectUri: "http://localhost:3000/connect/callback",
  scopes: ["openid"],
  subject,
  codeChallenge: codeChallengeS256(verifier),
});
expectThrow("revoked authorization cannot redeem", () =>
  redeemAuthorizationCode(revokedGrant.code, {
    codeVerifier: verifier,
    redirectUri: "http://localhost:3000/connect/callback",
  }),
  "authorization-revoked");

// Token exchange stub: consumes the code, issues no token.
__clearConnectStoresForTests();
const stubGrant = issueAuthorizationCode({
  clientId: "demo-connect-client",
  redirectUri: "http://localhost:3000/connect/callback",
  scopes: ["openid", "verified_human"],
  subject,
  codeChallenge: codeChallengeS256(verifier),
});
const stub = exchangeAuthorizationCodeStub(stubGrant.code, {
  codeVerifier: verifier,
  redirectUri: "http://localhost:3000/connect/callback",
});
check("exchange stub redeems but issues no token", stub.stub === true && stub.tokenIssued === false && stub.grant.subject === subject);
expectThrow("stub exchange is single-use too", () =>
  exchangeAuthorizationCodeStub(stubGrant.code, {
    codeVerifier: verifier,
    redirectUri: "http://localhost:3000/connect/callback",
  }),
  "unknown-or-reused-code");

// --- consent narrowing ---
const requested = ["openid", "verified_human", "score_band"] as const;
check(
  "narrowScopes keeps a subset",
  JSON.stringify(narrowScopes([...requested], ["openid", "score_band"])) === JSON.stringify(["openid", "score_band"]),
);
check(
  "narrowScopes always keeps openid (disabled checkbox is never submitted)",
  JSON.stringify(narrowScopes([...requested], ["score_band"])) === JSON.stringify(["openid", "score_band"]),
);
check(
  "narrowScopes drops unrequested + unknown scopes (tampered form cannot widen)",
  JSON.stringify(narrowScopes([...requested], ["openid", "profile-minimal", "wallet", "exact_score"])) ===
    JSON.stringify(["openid"]),
);
check(
  "narrowScopes dedupes",
  JSON.stringify(narrowScopes([...requested], ["openid", "openid", "verified_human"])) ===
    JSON.stringify(["openid", "verified_human"]),
);
check(
  "narrowScopes with nothing granted still signs in (openid only)",
  JSON.stringify(narrowScopes([...requested], [])) === JSON.stringify(["openid"]),
);

// --- passkeys ---
const pk = passkeyStatus();
check(
  "passkeys are implemented (login only, never proof of humanity)",
  pk.status === "implemented" && pk.supported === true && pk.note.includes("never proof of humanity"),
);

console.log(`\n${passed} connect checks passed`);
