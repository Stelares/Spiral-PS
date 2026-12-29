/**
 * Spiral Connect end-to-end checks (dev/test only, no database):
 * - Full flow: authorize -> consent (code) -> token -> userinfo,
 *   refresh rotation, revocation, logout.
 * - Negatives: wrong audience, expired code, replayed code, wrong
 *   PKCE verifier, wrong redirect_uri, revoked refresh token,
 *   consent denied (authorization revoked), unknown scope, tampered
 *   ID token, logout revokes refresh.
 * Run: bun scripts/test-connect-e2e.ts
 */
export {};
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";
process.env.CONNECT_DEMO_REDIRECT_URIS = "https://preview.example.com/connect/callback";

const {
  CONNECT_ISSUER,
  DEMO_CLIENT_ID,
  authenticateClient,
  connectSubjectForPass,
  demoRedirectUris,
  ensureConnectSchema,
  getConnectClient,
  issueCodeDB,
  issueTokens,
  isAuthorizationRevokedDB,
  redeemCodeDB,
  refreshTokens,
  registerConnectClient,
  revokeAllRefreshTokens,
  revokeAuthorizationDB,
  revokeToken,
  userinfoClaims,
  validateAuthorizeRequest,
  verifyAccessToken,
  verifyIdToken,
  __resetConnectStoreForTests,
} = await import("../lib/connect-server");

const {
  codeChallengeS256,
  generateCodeVerifier,
  generateNonce,
  generateState,
  parseScopes,
} = await import("../lib/connect");

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}
async function expectThrow(name: string, fn: () => Promise<unknown> | unknown, want: string) {
  try {
    await fn();
    check(name, false, "did not throw");
  } catch (error) {
    const text = `${(error as Error).name}: ${(error as Error).message}`;
    check(name, text.includes(want), text);
  }
}

await __resetConnectStoreForTests();
await ensureConnectSchema();

// --- seed: demo client + env redirect URIs -------------------------------
const demo = await getConnectClient(DEMO_CLIENT_ID);
check("demo client seeded as public", demo !== null && demo.isPublic === true);
check(
  "demo redirect URIs include defaults + env list",
  demo !== null &&
    demo.redirectUris.includes("http://localhost:3000/connect/callback") &&
    demo.redirectUris.includes("https://www.spiralid.com/connect/callback") &&
    demo.redirectUris.includes("https://preview.example.com/connect/callback"),
  demo?.redirectUris.join(",") ?? "",
);
check("demoRedirectUris() has no hardcoded preview host", !demoRedirectUris().some((u) => u.includes("vercel.app")));
check("public client needs no secret", (await authenticateClient({ clientId: DEMO_CLIENT_ID })) !== null);
await expectThrow("unknown client rejected", () => authenticateClient({ clientId: "nope" }), "invalid_client");

// Confidential client: secret auth works, wrong secret fails.
await registerConnectClient({
  clientId: "confidential-test",
  redirectUris: ["https://app.example.com/connect/callback"],
  isPublic: false,
  clientSecret: "top-secret-value",
});
check(
  "confidential client authenticates with the right secret",
  (await authenticateClient({ clientId: "confidential-test", secret: "top-secret-value" })).clientId === "confidential-test",
);
await expectThrow(
  "confidential client rejects a wrong secret",
  () => authenticateClient({ clientId: "confidential-test", secret: "wrong" }),
  "invalid_client",
);
await expectThrow(
  "confidential client rejects a missing secret",
  () => authenticateClient({ clientId: "confidential-test" }),
  "invalid_client",
);

// --- authorize validation ------------------------------------------------
const verifier = generateCodeVerifier();
const challenge = codeChallengeS256(verifier);
const state = generateState();
const nonce = generateNonce();
const redirectUri = "http://localhost:3000/connect/callback";
const goodParams = new URLSearchParams({
  response_type: "code",
  client_id: DEMO_CLIENT_ID,
  redirect_uri: redirectUri,
  scope: "openid verified_human score_band",
  state,
  nonce,
  code_challenge: challenge,
  code_challenge_method: "S256",
});
const valid = await validateAuthorizeRequest(goodParams);
check("authorize request validates", valid.ok === true);
if (valid.ok) {
  check("authorize scopes parsed", valid.request.scopes.join(" ") === "openid verified_human score_band");
}
const badScope = await validateAuthorizeRequest(
  new URLSearchParams({ ...Object.fromEntries(goodParams), scope: "openid wallet" }),
);
check("unknown scope rejected (invalid_scope)", !badScope.ok && badScope.error === "invalid_scope");
const badRedirect = await validateAuthorizeRequest(
  new URLSearchParams({ ...Object.fromEntries(goodParams), redirect_uri: "https://evil.com/connect/callback" }),
);
check("unregistered redirect rejected", !badRedirect.ok && badRedirect.error === "invalid_request");
check("unknown scope via parseScopes", !parseScopes("openid wallet exact_score").ok);

// --- full flow: consent -> code -> token -> userinfo ----------------------
const subject = connectSubjectForPass("spiral_testpass123", DEMO_CLIENT_ID);
const otherSubject = connectSubjectForPass("spiral_testpass123", "other-client");
check("pairwise subject differs per client", subject !== otherSubject);
const profile = { verifiedHuman: true, basicVerified: true, scoreBand: "75-100" as const, handle: "@demo", authTime: 1_700_000_000 };

const { code } = await issueCodeDB({
  clientId: DEMO_CLIENT_ID,
  subject,
  redirectUri,
  scopes: ["openid", "verified_human", "score_band"],
  codeChallenge: challenge,
  nonce,
  profile,
});
const grant = await redeemCodeDB(code, { codeVerifier: verifier, redirectUri });
check("code redeems to the right grant", grant.subject === subject && grant.clientId === DEMO_CLIENT_ID);
check("grant carries the nonce", grant.nonce === nonce);

const tokens = await issueTokens({
  subject: grant.subject,
  clientId: grant.clientId,
  scopes: grant.scopes,
  nonce: grant.nonce,
  profile: grant.profile,
});
check("token set has all three tokens", Boolean(tokens.access_token && tokens.id_token && tokens.refresh_token));
check("token_type Bearer, expires_in 3600", tokens.token_type === "Bearer" && tokens.expires_in === 3600);
check("scope echoed", tokens.scope === "openid verified_human score_band");

const access = await verifyAccessToken(tokens.access_token, DEMO_CLIENT_ID);
check("access token verifies for its audience", access.sub === subject);
check("access token issuer is spiralid.com", access.iss === CONNECT_ISSUER);
check("access token carries the granted claims", access.verified_human === true && access.score_band === "75-100");
check("access token never carries a wallet or exact score", access.wallet === undefined && access.score === undefined);

const idPayload = await verifyIdToken(tokens.id_token, DEMO_CLIENT_ID, nonce);
check("ID token verifies with nonce", idPayload.sub === subject && idPayload.nonce === nonce);
check("ID token carries verified_human + score_band", idPayload.verified_human === true && idPayload.score_band === "75-100");
check("ID token has auth_time", typeof idPayload.auth_time === "number");
await expectThrow("ID token nonce mismatch rejected", () => verifyIdToken(tokens.id_token, DEMO_CLIENT_ID, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"), "nonce-mismatch");

const claims = userinfoClaims(subject, ["openid", "verified_human", "score_band"], profile);
check(
  "userinfo returns only granted claims",
  claims.sub === subject && claims.verified_human === true && claims.score_band === "75-100" && claims.preferred_handle === undefined,
);
const minimal = userinfoClaims(subject, ["openid"], profile);
check("userinfo with openid only returns sub only", Object.keys(minimal).join(",") === "sub");
const withHandle = userinfoClaims(subject, ["openid", "profile-minimal"], profile);
check("userinfo profile-minimal returns handle", withHandle.preferred_handle === "@demo");

// --- refresh rotation ------------------------------------------------------
const refreshed = await refreshTokens(tokens.refresh_token, DEMO_CLIENT_ID);
check("refresh rotates to a new token set", refreshed.refresh_token !== tokens.refresh_token);
const refreshedAccess = await verifyAccessToken(refreshed.access_token, DEMO_CLIENT_ID);
check("refreshed access token verifies", refreshedAccess.sub === subject);
await expectThrow("old refresh token is dead after rotation", () => refreshTokens(tokens.refresh_token, DEMO_CLIENT_ID), "invalid_grant");

// Reuse detection (BCP §4.12.2): replaying the rotated token revokes
// the whole family — the replacement token minted above is dead too.
await expectThrow(
  "replayed rotated token revokes the token family",
  () => refreshTokens(refreshed.refresh_token, DEMO_CLIENT_ID),
  "invalid_grant",
);

// --- negatives ---------------------------------------------------------------
await expectThrow("wrong audience rejected", () => verifyAccessToken(tokens.access_token, "other-client"), "JWTClaimValidationFailed");

const { code: expiredCode } = await issueCodeDB({
  clientId: DEMO_CLIENT_ID,
  subject,
  redirectUri,
  scopes: ["openid"],
  codeChallenge: challenge,
  nonce,
  profile,
  nowMs: Date.now() - 11 * 60 * 1000,
});
await expectThrow("expired code rejected", () => redeemCodeDB(expiredCode, { codeVerifier: verifier, redirectUri }), "code-expired");

const { code: replayCode } = await issueCodeDB({
  clientId: DEMO_CLIENT_ID,
  subject,
  redirectUri,
  scopes: ["openid"],
  codeChallenge: challenge,
  nonce,
  profile,
});
await redeemCodeDB(replayCode, { codeVerifier: verifier, redirectUri });
await expectThrow("replayed code rejected", () => redeemCodeDB(replayCode, { codeVerifier: verifier, redirectUri }), "unknown-or-reused-code");

const wrongVerifier = generateCodeVerifier();
const { code: pkceCode } = await issueCodeDB({
  clientId: DEMO_CLIENT_ID,
  subject,
  redirectUri,
  scopes: ["openid"],
  codeChallenge: challenge,
  nonce,
  profile,
});
await expectThrow("wrong PKCE verifier rejected", () => redeemCodeDB(pkceCode, { codeVerifier: wrongVerifier, redirectUri }), "pkce-mismatch");

const { code: redirectCode } = await issueCodeDB({
  clientId: DEMO_CLIENT_ID,
  subject,
  redirectUri,
  scopes: ["openid"],
  codeChallenge: challenge,
  nonce,
  profile,
});
await expectThrow(
  "wrong redirect_uri rejected",
  () => redeemCodeDB(redirectCode, { codeVerifier: verifier, redirectUri: "https://www.spiralid.com/connect/callback" }),
  "redirect-mismatch",
);

// Consent denied: authorization revoked before redemption.
const { code: deniedCode } = await issueCodeDB({
  clientId: DEMO_CLIENT_ID,
  subject,
  redirectUri,
  scopes: ["openid"],
  codeChallenge: challenge,
  nonce,
  profile,
});
await revokeAuthorizationDB(subject, DEMO_CLIENT_ID);
check("authorization shows as revoked", await isAuthorizationRevokedDB(subject, DEMO_CLIENT_ID));
await expectThrow("revoked authorization cannot redeem", () => redeemCodeDB(deniedCode, { codeVerifier: verifier, redirectUri }), "authorization-revoked");
// (Fresh subject for the remaining checks, so the revocation above does not leak in.)
const subject2 = connectSubjectForPass("spiral_testpass456", DEMO_CLIENT_ID);

// Tampered ID token: flip one character in the payload segment.
const parts = tokens.id_token.split(".");
const tamperedPayload = `${parts[1].slice(0, 10)}${parts[1][10] === "A" ? "B" : "A"}${parts[1].slice(11)}`;
const tampered = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
let tamperRejected = false;
try {
  await verifyIdToken(tampered, DEMO_CLIENT_ID, nonce);
} catch {
  tamperRejected = true;
}
check("tampered ID token rejected", tamperRejected);

// Revoked refresh token.
const tokens2 = await issueTokens({
  subject: subject2,
  clientId: DEMO_CLIENT_ID,
  scopes: ["openid"],
  nonce: null,
  profile: { ...profile, handle: null },
});
await revokeToken(tokens2.refresh_token);
await expectThrow("revoked refresh token rejected", () => refreshTokens(tokens2.refresh_token, DEMO_CLIENT_ID), "invalid_grant");

// Revoked access token (by jti).
await revokeToken(tokens2.access_token);
await expectThrow("revoked access token rejected", () => verifyAccessToken(tokens2.access_token, DEMO_CLIENT_ID), "token_revoked");

// Logout revokes refresh: fresh tokens, revoke-all, refresh must fail.
const tokens3 = await issueTokens({
  subject: subject2,
  clientId: DEMO_CLIENT_ID,
  scopes: ["openid", "verified_human"],
  nonce: null,
  profile: { ...profile, handle: null },
});
const revokedCount = await revokeAllRefreshTokens(subject2);
check("logout revokes the live refresh tokens", revokedCount >= 1, `revoked=${revokedCount}`);
await expectThrow("refresh after logout rejected", () => refreshTokens(tokens3.refresh_token, DEMO_CLIENT_ID), "invalid_grant");
check("unknown token revocation still returns false (route answers 200 anyway)", (await revokeToken("definitely-not-a-token")) === false);

// --- P2-7 (2026-12-28): /revoke verifies the JWT signature ----------
// A forged JWT — same jti as a live token, signed with a different
// Ed25519 key — must not revoke anything. The old code decoded the
// JWT without checking the signature, so this forgery would have
// killed the live token.
const { decodeJwt, generateKeyPair, SignJWT } = await import("jose");
const { privateKey: forgePrivateKey } = await generateKeyPair("EdDSA");
const liveTokens = await issueTokens({
  subject: subject2,
  clientId: DEMO_CLIENT_ID,
  scopes: ["openid"],
  nonce: null,
  profile: { ...profile, handle: null },
});
const liveJti = (decodeJwt(liveTokens.access_token) as { jti?: string }).jti;
const forgedSameJti = await new SignJWT({ scope: "openid" })
  .setProtectedHeader({ alg: "EdDSA", kid: "forged", typ: "JWT" })
  .setIssuer(CONNECT_ISSUER)
  .setAudience(DEMO_CLIENT_ID)
  .setSubject(subject2)
  .setJti(liveJti ?? "missing-jti")
  .setIssuedAt()
  .setExpirationTime("1h")
  .sign(forgePrivateKey);
check("forged JWT reusing a live jti is refused", (await revokeToken(forgedSameJti)) === false);
check(
  "live token survives the forged revocation attempt",
  (await verifyAccessToken(liveTokens.access_token, DEMO_CLIENT_ID).catch(() => null)) !== null,
);
await expectThrow("forged JWT does not verify", () => verifyAccessToken(forgedSameJti, DEMO_CLIENT_ID), "signature verification failed");
// The properly signed token revokes fine, and re-revoking is idempotent.
check("properly signed access token revokes", (await revokeToken(liveTokens.access_token)) === true);
await expectThrow("revoked access token rejected", () => verifyAccessToken(liveTokens.access_token, DEMO_CLIENT_ID), "token_revoked");
check("re-revoking an already revoked token is idempotent", (await revokeToken(liveTokens.access_token)) === true);

// Confidential-client binding: only the owning client, authenticated,
// may revoke its tokens. The "confidential-test" client (secret
// "top-secret-value") was registered above.
const confSubject = connectSubjectForPass("spiral_testpass456", "confidential-test");
const confTokens = await issueTokens({
  subject: confSubject,
  clientId: "confidential-test",
  scopes: ["openid"],
  nonce: null,
  profile: { ...profile, handle: null },
});
check(
  "confidential refresh token refused without client auth",
  (await revokeToken(confTokens.refresh_token)) === false,
);
check(
  "confidential access token refused without client auth",
  (await revokeToken(confTokens.access_token)) === false,
);
check(
  "confidential refresh token refused for a different client",
  (await revokeToken(confTokens.refresh_token, { clientId: DEMO_CLIENT_ID })) === false,
);
check(
  "confidential access token refused for a different client",
  (await revokeToken(confTokens.access_token, { clientId: DEMO_CLIENT_ID })) === false,
);
check(
  "confidential access token still verifies after refused revocations",
  (await verifyAccessToken(confTokens.access_token, "confidential-test").catch(() => null)) !== null,
);
// The refresh token's liveness can only be proven by using it (which
// rotates it): keep the replacement for the revoke-with-auth check.
const rotated = await refreshTokens(confTokens.refresh_token, "confidential-test").catch(() => null);
check(
  "confidential refresh token still usable after refused revocation (rotation succeeds)",
  rotated !== null,
);
check(
  "rotated refresh token revokes with owning client auth",
  rotated !== null && (await revokeToken(rotated.refresh_token, { clientId: "confidential-test" })) === true,
);
check(
  "confidential access token revokes with owning client auth",
  (await revokeToken(confTokens.access_token, { clientId: "confidential-test" })) === true,
);
await expectThrow(
  "revoked confidential access token rejected",
  () => verifyAccessToken(confTokens.access_token, "confidential-test"),
  "token_revoked",
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
