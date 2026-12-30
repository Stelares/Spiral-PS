/**
 * OIDC (Google) checks — slice D.
 *
 * Local mock OIDC provider only: in-test JWKS + signed id_tokens, no
 * network, no real credentials, no database. The identity-resolution
 * cases run against an in-memory fake of the OidcIdentityStore
 * interface (the production store is slice A's lib/auth-identity.ts
 * + the v2_oidc_email_hashes table).
 *
 * Run: bun scripts/test-oidc.ts
 */
import { generateKeyPair, exportJWK, SignJWT } from "jose";

export {};

// --- env: deterministic, no production DB, no real secrets. ---
for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
]) {
  delete process.env[name];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.SESSION_SECRET = "test-only-oidc-secret-not-production";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";

const {
  buildAuthorizeUrl,
  consumeOidcState,
  createMemoryOidcStateStoreForTests,
  discoverProvider,
  exchangeCode,
  getProviderStatus,
  hashEmail,
  maskEmail,
  newOidcState,
  providerNotConfiguredBody,
  providerSubjectHash,
  recordOidcState,
  resolveOidcLogin,
  isSafeConnectReturn,
  sanitizeNext,
  setOidcStateStore,
  signOidcState,
  verifyIdToken,
  verifyOidcState,
} = await import("../lib/oidc");
import type { OidcIdentityStore } from "../lib/oidc";
const { parseSessionToken, signSessionToken } = await import("../lib/session");

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name}${extra ? ` ${extra}` : ""}`);
  if (cond) passed++;
  else {
    failed++;
    process.exitCode = 1;
  }
}

// --- Mock OIDC provider (RSA) ----------------------------------------------
const { publicKey: rsaPublic, privateKey: rsaPrivate } = await generateKeyPair("RS256");
const rsaJwk = await exportJWK(rsaPublic);
rsaJwk.kid = "mock-rsa-key-1";
const GOOGLE_ISSUER = "https://accounts.google.com";

let currentIdToken = "";
const lastTokenRequest: { value: { headers?: Record<string, string>; body?: string } | null } = { value: null };
async function makeIdToken(overrides: {
  sub?: string;
  iss?: string;
  aud?: string;
  email?: string;
  nonce?: string;
  expired?: boolean;
  alg?: "RS256" | "HS256";
  key?: unknown;
} = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  // jose SignJWT has no setNonce; the nonce goes in the payload.
  const withNonce = new SignJWT({
    email_verified: true,
    ...(overrides.email !== undefined ? { email: overrides.email } : {}),
    ...(overrides.nonce !== undefined ? { nonce: overrides.nonce } : {}),
  })
    .setProtectedHeader({
      alg: overrides.alg ?? "RS256",
      kid: "mock-rsa-key-1",
      typ: "JWT",
    })
    .setIssuer(overrides.iss ?? GOOGLE_ISSUER)
    .setAudience(overrides.aud ?? "test-google-client-id")
    .setSubject(overrides.sub ?? "google-sub-123")
    .setIssuedAt(now)
    .setExpirationTime(overrides.expired ? now - 60 : now + 3600);
  const key = (overrides.key ?? rsaPrivate) as Parameters<typeof withNonce.sign>[0];
  return withNonce.sign(key);
}

const mockFetch = (async (url: unknown, init?: unknown) => {
  const href = String(url);
  const json = (data: unknown) => new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
  if (href.endsWith("/.well-known/openid-configuration")) {
    const issuer = GOOGLE_ISSUER;
    const host = issuer.replace("https://", "");
    return json({
      issuer,
      authorization_endpoint: `https://${host}/o/oauth2/v2/auth`,
      token_endpoint: `https://${host}/token`,
      jwks_uri: `https://${host}/oauth2/v3/certs`,
    });
  }
  if (href.endsWith("/oauth2/v3/certs") || href.endsWith("/auth/keys")) {
    return json({ keys: [rsaJwk] });
  }
  if (href.endsWith("/token")) {
    // P2-6: capture the token request so the test can prove the
    // client secret is sent exactly once (Basic header, not body).
    lastTokenRequest.value = init as { headers?: Record<string, string>; body?: string };
    return json({
      id_token: currentIdToken,
      access_token: "mock-access-token",
      token_type: "Bearer",
      expires_in: 3600,
    });
  }
  return new Response("not found", { status: 404 });
}) as unknown as typeof fetch;

// --- 1. Unconfigured provider -> 501 shape, never a fake login ------------
{
  delete process.env.GOOGLE_CLIENT_SECRET;
  const status = getProviderStatus("google");
  check("unconfigured google reports configured:false", status.configured === false);
  check("unconfigured reason names the env vars", (status.reason ?? "").includes("GOOGLE_CLIENT_SECRET"));
  check("unconfigured setupUrl is Google Cloud Console", status.setupUrl.includes("console.cloud.google.com"));
  const body = providerNotConfiguredBody("google");
  check("501 body carries configured/provider/reason/setupUrl",
    body.configured === false && body.provider === "google" && Boolean(body.reason) && Boolean(body.setupUrl));
  process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
  check("configured google reports configured:true", getProviderStatus("google").configured === true);
}

// --- 2. Discovery + authorize URL -------------------------------------------
const discovered = await discoverProvider("google", mockFetch);
check("discovery returns endpoints", discovered.authorizationEndpoint.includes("accounts.google.com") && Boolean(discovered.tokenEndpoint) && Boolean(discovered.jwksUri));
{
  const state = newOidcState("google", "/auth/account");
  const url = new URL(buildAuthorizeUrl("google", discovered, {
    redirectUri: "https://www.spiralid.com/api/auth/oidc/google/callback",
    state: state.state,
    nonce: state.nonce,
  }));
  check("authorize URL has code flow + scope openid email profile",
    url.searchParams.get("response_type") === "code" &&
    url.searchParams.get("scope") === "openid email profile" &&
    url.searchParams.get("client_id") === "test-google-client-id" &&
    url.searchParams.get("state") === state.state &&
    url.searchParams.get("nonce") === state.nonce);
}

// --- 3. Positive exchange + verification ------------------------------------
const NONCE = "test-nonce-abc";
currentIdToken = await makeIdToken({ nonce: NONCE, email: "dev@example.com" });
{
  const tokens = await exchangeCode("google", "mock-code", "https://www.spiralid.com/api/auth/oidc/google/callback", discovered, mockFetch);
  check("exchange returns the id_token", tokens.idToken === currentIdToken);
  const claims = await verifyIdToken("google", tokens.idToken, { nonce: NONCE, jwksUri: discovered.jwksUri, fetcher: mockFetch });
  check("verified id_token yields sub/iss/email", claims.sub === "google-sub-123" && claims.iss === GOOGLE_ISSUER && claims.email === "dev@example.com");
  check("provider subject hash is stable + differs by sub",
    providerSubjectHash(GOOGLE_ISSUER, "google-sub-123") === providerSubjectHash(GOOGLE_ISSUER, "google-sub-123") &&
    providerSubjectHash(GOOGLE_ISSUER, "google-sub-123") !== providerSubjectHash(GOOGLE_ISSUER, "other-sub"));
  check("email hash is case-insensitive, masked display hides it",
    hashEmail("Dev@Example.com") === hashEmail("dev@example.com") && maskEmail("dev@example.com") === "d•••@•••.com" && !maskEmail("dev@example.com").includes("dev@"));
}

// --- 4. Negative id_token cases ----------------------------------------------
async function expectVerifyReject(name: string, token: string, nonce = NONCE) {
  try {
    await verifyIdToken("google", token, { nonce, jwksUri: discovered.jwksUri, fetcher: mockFetch });
    check(name, false, "(accepted a bad token)");
  } catch {
    check(name, true);
  }
}
await expectVerifyReject("wrong nonce rejected", await makeIdToken({ nonce: "someone-elses-nonce", email: "dev@example.com" }));
await expectVerifyReject("wrong audience rejected", await makeIdToken({ nonce: NONCE, aud: "another-client" }));
await expectVerifyReject("expired id_token rejected", await makeIdToken({ nonce: NONCE, expired: true }));
await expectVerifyReject("wrong issuer rejected", await makeIdToken({ nonce: NONCE, iss: "https://evil.example.com" }));
{
  // HS256 token signed with a shared secret must not pass an RS256/ES256 check.
  const hs = await new SignJWT({ nonce: NONCE })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(GOOGLE_ISSUER)
    .setAudience("test-google-client-id")
    .setSubject("google-sub-123")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode("attacker-shared-secret"));
  await expectVerifyReject("HS256 token rejected (RS256/ES256 only)", hs);
}

// --- 5. State+nonce cookie ---------------------------------------------------
{
  const state = newOidcState("google", "/auth/account");
  const signed = signOidcState(state);
  const back = verifyOidcState(signed);
  check("state cookie round-trips", back?.state === state.state && back?.nonce === state.nonce && back?.next === "/auth/account");
  const tampered = `${signed[0] === "A" ? "B" : "A"}${signed.slice(1)}`;
  check("tampered state cookie rejected", tampered !== signed && verifyOidcState(tampered) === null);
  const old = signOidcState({ ...state, createdAt: Date.now() - 11 * 60_000 });
  check("state older than 10 min rejected", verifyOidcState(old) === null);
  const future = signOidcState({ ...state, createdAt: Date.now() + 10 * 60_000 });
  check("state from the future rejected", verifyOidcState(future) === null);
  check("garbage state rejected", verifyOidcState("not-a-state") === null);
}

// --- 6. sanitizeNext ----------------------------------------------------------
check("sanitizeNext allows same-origin paths", sanitizeNext("/dashboard") === "/dashboard" && sanitizeNext("/auth/account") === "/auth/account");
check("sanitizeNext rejects absolute + protocol-relative URLs", sanitizeNext("https://evil.com") === undefined && sanitizeNext("//evil.com") === undefined);
check("sanitizeNext accepts only plain local paths", ["/\t/a.example", "/\n/a.example", "/\r/a.example"].every((next) => sanitizeNext(next) === undefined));
check("sanitizeNext rejects /api/* and backslashes", sanitizeNext("/api/auth/logout") === undefined && sanitizeNext("/dash\\board") === undefined);

// --- 7. Identity resolution (in-memory fake store) ---------------------------
function makeFakeStore(): OidcIdentityStore & {
  identities: Map<string, { providers: Map<string, Set<string>>; emailHashes: Set<string> }>;
} {
  const identities = new Map<string, { providers: Map<string, Set<string>>; emailHashes: Set<string> }>();
  let n = 0;
  const store: OidcIdentityStore & { identities: typeof identities } = {
    identities,
    async findByProvider(provider, subjectHash) {
      for (const [id, record] of identities) {
        if (record.providers.get(provider)?.has(subjectHash)) return { id };
      }
      return null;
    },
    async findIdentitiesByEmailHash(emailHash) {
      const out: string[] = [];
      for (const [id, record] of identities) if (record.emailHashes.has(emailHash)) out.push(id);
      return out;
    },
    async create() {
      const id = `identity_test_${++n}`;
      identities.set(id, { providers: new Map(), emailHashes: new Set() });
      return { id };
    },
    async link(identityId, provider, subjectHash) {
      const record = identities.get(identityId);
      if (!record) throw new Error("no such identity");
      for (const [id, other] of identities) {
        if (id !== identityId && other.providers.get(provider)?.has(subjectHash)) {
          throw Object.assign(new Error("already linked"), { code: "ALREADY_LINKED" });
        }
      }
      const subjects = record.providers.get(provider) ?? new Set<string>();
      subjects.add(subjectHash);
      record.providers.set(provider, subjects);
    },
    async recordEmailHash(identityId, emailHash) {
      identities.get(identityId)?.emailHashes.add(emailHash);
    },
  };
  return store;
}

{
  const store = makeFakeStore();
  const subject = providerSubjectHash(GOOGLE_ISSUER, "google-sub-123");
  const email = hashEmail("dev@example.com");

  // Unknown provider, no session -> create.
  const created = await resolveOidcLogin({ provider: "google", subjectHash: subject, emailHash: email, display: "d•••@•••.com", currentIdentityId: null }, store);
  check("first Google login creates a new identity", created.action === "created" && created.identityId.startsWith("identity_test_") && created.emailNotice === false);

  // Same provider again, no session -> sign in as the same identity.
  const again = await resolveOidcLogin({ provider: "google", subjectHash: subject, emailHash: email, display: null, currentIdentityId: null }, store);
  check("returning Google login signs in as the same identity", again.action === "signin" && again.identityId === created.identityId);

  // Email collision: a DIFFERENT Google sub, same email -> new identity, notice, no merge.
  const collision = await resolveOidcLogin({ provider: "google", subjectHash: providerSubjectHash(GOOGLE_ISSUER, "google-sub-999"), emailHash: email, display: null, currentIdentityId: null }, store);
  check("email collision creates a SEPARATE identity with notice (no merge)",
    collision.action === "created" && collision.identityId !== created.identityId && collision.emailNotice === true);
  check("collision did not steal the first identity's link",
    (await store.findByProvider("google", subject))?.id === created.identityId);

  // Link-while-signed-in: current identity links a second Google account.
  const linked = await resolveOidcLogin({ provider: "google", subjectHash: providerSubjectHash(GOOGLE_ISSUER, "google-sub-2"), display: null, currentIdentityId: created.identityId }, store);
  check("link-while-signed-in links to the SAME identity", linked.action === "linked" && linked.identityId === created.identityId);

  // Same provider again while signed in -> already-linked.
  const already = await resolveOidcLogin({ provider: "google", subjectHash: providerSubjectHash(GOOGLE_ISSUER, "google-sub-2"), display: null, currentIdentityId: created.identityId }, store);
  check("re-linking the same provider is already-linked", already.action === "already-linked" && already.identityId === created.identityId);

  // Provider linked to a DIFFERENT identity -> provider-taken, no steal.
  const taken = await resolveOidcLogin({ provider: "google", subjectHash: subject, display: null, currentIdentityId: collision.identityId }, store);
  check("provider linked elsewhere is provider-taken (no merge, no steal)", taken.action === "provider-taken" && taken.identityId === collision.identityId);

  // Link race: store throws ALREADY_LINKED -> provider-taken.
  const racy = makeFakeStore();
  const raceSubject = providerSubjectHash(GOOGLE_ISSUER, "race-sub");
  await racy.link("identity_test_1", "google", raceSubject, null).catch(() => null);
  // Seed identity_test_1 manually so the race path is reachable:
  const seeded = await racy.create();
  await racy.link(seeded.id, "google", raceSubject, null);
  const other = await racy.create();
  const race = await resolveOidcLogin({ provider: "google", subjectHash: raceSubject, display: null, currentIdentityId: other.id }, racy);
  check("ALREADY_LINKED race maps to provider-taken", race.action === "provider-taken");
}

// --- 8. Identity session token round-trip -------------------------------------
{
  const token = await signSessionToken({
    address: "",
    createdAt: Date.now(),
    identityId: "identity_test_1",
    methods: ["google"],
  });
  const parsed = await parseSessionToken(token);
  check("identity session token parses with identityId + methods, no verification snapshot",
    parsed?.claims.identityId === "identity_test_1" && parsed?.claims.methods?.includes("google") === true && (parsed?.claims as unknown as Record<string, unknown>).isHumanVerified === undefined);
}

// --- 9. isSafeConnectReturn (open-redirect guard, P1-1) --------------------
{
  const legit = "/api/connect/authorize?response_type=code&client_id=spiral-client&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb&state=abc&nonce=xyz";
  check("isSafeConnectReturn allows legitimate relative authorize URL", isSafeConnectReturn(legit) === true);
  check("isSafeConnectReturn allows relative authorize URL with PKCE params",
    isSafeConnectReturn("/api/connect/authorize?response_type=code&client_id=c&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb&code_challenge=ch&code_challenge_method=S256") === true);
  // P1-1 regression: an absolute URL whose PATH looks like the authorize
  // endpoint used to pass the pathname check and redirect a logged-in
  // user to the attacker's domain.
  check("isSafeConnectReturn rejects absolute evil URL",
    isSafeConnectReturn("https://evil.example/api/connect/authorize?client_id=x&redirect_uri=https://evil.example/cb") === false);
  check("isSafeConnectReturn rejects protocol-relative evil URL",
    isSafeConnectReturn("//evil.example/api/connect/authorize?client_id=x&redirect_uri=https://evil.example/cb") === false);
  check("isSafeConnectReturn rejects absolute URL on our own host (must be relative)",
    isSafeConnectReturn("https://www.spiralid.com/api/connect/authorize?client_id=x&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb") === false);
  check("isSafeConnectReturn rejects wrong pathname", isSafeConnectReturn("/api/connect/callback?client_id=x&redirect_uri=y") === false);
  check("isSafeConnectReturn rejects missing client_id",
    isSafeConnectReturn("/api/connect/authorize?redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb") === false);
  check("isSafeConnectReturn rejects missing redirect_uri",
    isSafeConnectReturn("/api/connect/authorize?client_id=x") === false);
  check("isSafeConnectReturn rejects unknown param",
    isSafeConnectReturn("/api/connect/authorize?client_id=x&redirect_uri=y&evil=1") === false);
  check("isSafeConnectReturn rejects empty/null", isSafeConnectReturn("") === false && isSafeConnectReturn(null) === false && isSafeConnectReturn(undefined) === false);
}

// --- 10. P2-6: single-use state, HKDF key, single client-secret send -------
{
// Single-use store (fresh in-memory store for this test).
setOidcStateStore(createMemoryOidcStateStoreForTests());
const state = newOidcState("google", "/auth/account");
check("recordOidcState accepts a fresh state", (await recordOidcState(state.state)) === true);
check("recordOidcState refuses the same state twice", (await recordOidcState(state.state)) === false);
check("consumeOidcState succeeds exactly once", (await consumeOidcState(state.state)) === true);
check("consumeOidcState refuses a replayed state", (await consumeOidcState(state.state)) === false);
check("consumeOidcState refuses a never-recorded state", (await consumeOidcState("never-recorded-state")) === false);
// Stateles signature verification still works alongside the store.
const signed = signOidcState(state);
check("signed state still verifies after consume (signature layer unchanged)",
  verifyOidcState(signed)?.state === state.state);
setOidcStateStore(null);
}

// --- 10b. P2-6: HKDF-derived state key (raw SESSION_SECRET no longer signs) --
{
  const state = newOidcState("google");
  const signed = signOidcState(state);
  check("state signed under the HKDF key verifies", verifyOidcState(signed)?.state === state.state);
  const rawSecret = Buffer.from(process.env.SESSION_SECRET ?? "");
  check("state does NOT verify under the raw SESSION_SECRET",
    verifyOidcState(signed, rawSecret) === null);
  // P2-11: no secret at all -> throw, not a dev-fallback signature.
  delete process.env.SESSION_SECRET;
  let threw = false;
  try {
    signOidcState(state);
  } catch {
    threw = true;
  }
  check("signOidcState throws with SESSION_SECRET unset (no dev fallback)", threw);
  process.env.SESSION_SECRET = "test-only-oidc-secret-not-production";
}

// --- 10c. P2-6: exchangeCode sends the client secret exactly once -----------
{
  lastTokenRequest.value = null;
  currentIdToken = await makeIdToken({ nonce: NONCE, email: "dev@example.com" });
  await exchangeCode("google", "mock-code", "https://www.spiralid.com/api/auth/oidc/google/callback", discovered, mockFetch);
  const captured = lastTokenRequest.value as { headers?: Record<string, string>; body?: string } | null;
  check("token endpoint was called", captured !== null);
  if (!captured) throw new Error("token endpoint was not called");
  const body = new URLSearchParams(captured.body ?? "");
  const auth = captured.headers?.Authorization ?? "";
  const basic = Buffer.from(auth.replace(/^Basic /, ""), "base64").toString("utf8");
  check("exchangeCode sends no client_secret in the POST body", !body.has("client_secret"));
  check("exchangeCode sends the secret once via Basic auth",
    auth.startsWith("Basic ") && basic === "test-google-client-id:test-google-client-secret");
  check("exchangeCode still sends grant_type/code/redirect_uri/client_id in the body",
    body.get("grant_type") === "authorization_code" && body.get("code") === "mock-code" &&
    body.get("redirect_uri") === "https://www.spiralid.com/api/auth/oidc/google/callback" &&
    body.get("client_id") === "test-google-client-id");
}

// --- 10d. P2-6: nonce comparison is timing-safe (non-string nonce rejected) --
{
  // A numeric nonce in the payload must not compare equal to anything.
  const numericNonce = await new SignJWT({ nonce: 12345, email_verified: true })
    .setProtectedHeader({ alg: "RS256", kid: "mock-rsa-key-1", typ: "JWT" })
    .setIssuer(GOOGLE_ISSUER)
    .setAudience("test-google-client-id")
    .setSubject("google-sub-123")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(rsaPrivate);
  await expectVerifyReject("non-string nonce rejected", numericNonce, "12345");
}

console.log(`\n${passed} passed, ${failed} failed`);
