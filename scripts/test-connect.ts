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
 */
export {};
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";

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
  connectSubject,
  issueAuthorizationCode,
  redeemAuthorizationCode,
  exchangeAuthorizationCodeStub,
  revokeAuthorization,
  isAuthorizationRevoked,
  AUTHORIZATION_CODE_TTL_MS,
  narrowScopes,
  passkeyStatus,
  __clearConnectStoresForTests,
} = await import("../lib/connect");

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
check("state tamper detected", !statesMatch(state, `${state.slice(0, -1)}A`));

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
