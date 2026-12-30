/**
 * Adding and removing sign-in methods, through the real route handlers
 * with a cookie jar and an in-memory stand-in for the tables involved.
 *
 * - Changes need a sign-in from the last 15 minutes; linking and token
 *   rotation do not count as one.
 * - A new account finishes its setup without being asked again, and
 *   nobody without a working method is asked for one.
 * - Unlinking ends the other sessions and leaves this browser signed
 *   in, without the removed method.
 *
 * Run: bun scripts/test-account-changes.ts
 */
import { mock } from "bun:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { NextRequest } from "next/server";

process.env.DATABASE_URL = "postgres://test:test@localhost:5432/unused";
process.env.SESSION_SECRET = "unit-test-secret";
process.env.GOOGLE_CLIENT_ID = "client";
process.env.GOOGLE_CLIENT_SECRET = "secret";
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;

let cookie = "";
mock.module("next/headers", () => ({
  cookies: async () => ({
    get: () => (cookie ? { value: cookie } : undefined),
    set: (_name: string, value: string) => { cookie = value; },
  }),
  headers: async () => new Headers(),
}));

interface Link { id: string; identity_id: string; provider: string; provider_subject_hash: string; secret_encrypted: string | null; display: null; created_at: Date }
let links: Link[] = [];
let credentials: { credential_id: string; identity_id: string; created_at: Date; last_used_at: null; transports: null; aaguid: null }[] = [];
let recoveryCodes = 0;
let watermarks = new Map<string, Date>();
let revoked = new Set<string>();
let revocationsFail = false;

function run(sql: string, p: unknown[] = []): { rows: unknown[]; rowCount: number } {
  const s = sql.replace(/\s+/g, " ").trim();
  const result = (rows: unknown[]) => ({ rows, rowCount: rows.length });
  if (/^(CREATE|ALTER|DO|BEGIN|COMMIT|ROLLBACK|UPDATE v2_identities|DELETE FROM v2_revoked_sessions|UPDATE v2_verifications)/.test(s)) return result([]);
  if (s.includes("v2_rate_limits")) return result([{ count: 1, hits: 1, reset_at: new Date(Date.now() + 60_000), window_start: new Date() }]);
  if (s.startsWith("SELECT revoked_before")) {
    const at = watermarks.get(p[0] as string);
    return result(at ? [{ revoked_before: at }] : []);
  }
  if (s.startsWith("INSERT INTO v2_session_revocations")) {
    if (revocationsFail) throw new Error("database unavailable");
    const now = new Date();
    for (const key of Array.isArray(p[0]) ? p[0] : [p[0]]) watermarks.set(key as string, now);
    return result([{ revoked_before: now }]);
  }
  if (s.startsWith("INSERT INTO v2_revoked_sessions")) { revoked.add(p[0] as string); return result([]); }
  if (s.startsWith("SELECT 1 FROM v2_revoked_sessions")) return result(revoked.has(p[0] as string) ? [{}] : []);
  if (s.includes("FROM v2_identities i") || s.includes("JOIN v2_linked_accounts")) {
    const hit = links.find((l) => l.provider === p[0] && l.provider_subject_hash === p[1]);
    return result(hit ? [{ id: hit.identity_id, created_at: hit.created_at, updated_at: hit.created_at }] : []);
  }
  if (/^SELECT id.* FROM v2_identities/.test(s)) return result([{ id: p[0], created_at: new Date(), updated_at: new Date() }]);
  if (s.startsWith("SELECT id FROM v2_passes")) return result([]);
  if (s.startsWith("SELECT") && s.includes("FROM v2_linked_accounts") && s.includes("identity_id = $1")) {
    const only = /provider = '(\w+)'/.exec(s)?.[1];
    return result(links.filter((l) => l.identity_id === p[0] && (!only || l.provider === only)));
  }
  if (s.startsWith("SELECT") && s.includes("FROM v2_linked_accounts") && s.includes("provider = $1")) {
    return result(links.filter((l) => l.provider === p[0] && l.provider_subject_hash === p[1]));
  }
  if (s.startsWith("INSERT INTO v2_linked_accounts")) {
    const [id, identity_id, provider, provider_subject_hash, , secret_encrypted] = p as string[];
    const row = { id, identity_id, provider, provider_subject_hash, secret_encrypted, display: null, created_at: new Date() };
    links.push(row);
    return result([row]);
  }
  if (s.startsWith("DELETE FROM v2_linked_accounts WHERE id = ANY")) {
    links = links.filter((l) => !(p[0] as string[]).includes(l.id));
    return result([]);
  }
  if (s.startsWith("SELECT") && s.includes("FROM v2_passkeys WHERE identity_id = $1")) {
    return result(credentials.filter((c) => c.identity_id === p[0]));
  }
  if (s.startsWith("DELETE FROM v2_passkeys WHERE identity_id = ANY")) {
    credentials = credentials.filter((c) => !(p[0] as string[]).includes(c.identity_id));
    return result([]);
  }
  if (s.startsWith("SELECT COUNT(*) AS n FROM v2_recovery_codes")) return result([{ n: String(recoveryCodes) }]);
  if (s.startsWith("DELETE FROM v2_recovery_codes") || s.startsWith("INSERT INTO v2_recovery_codes")) return result([]);
  if (s.startsWith("INSERT INTO v2_webauthn_challenges") || s.startsWith("DELETE FROM v2_webauthn_challenges")) return result([]);
  if (s.startsWith("INSERT INTO v2_identity_nonces")) return result([{ id: "nonce" }]);
  if (s.startsWith("SELECT created_at FROM v2_identity_nonces")) return result([{ created_at: new Date() }]);
  if (s.startsWith("DELETE FROM v2_identity_nonces")) return result([]);
  throw new Error(`unexpected query: ${s}`);
}
const pool = {
  query: async (sql: string, p?: unknown[]) => run(sql, p),
  connect: async () => ({ query: async (sql: string, p?: unknown[]) => run(sql, p), release: () => undefined }),
  on: () => pool,
};
(globalThis as unknown as { spiralPool: unknown }).spiralPool = pool;

const session = await import("../lib/session");
const { hashSubject } = await import("../lib/auth-identity");
const { encryptField } = await import("../lib/crypto");
const { safeLocalPath } = await import("../lib/safe-path");
const linkedRoute = await import("../app/api/auth/linked/route");
const passkeyOptions = await import("../app/api/auth/passkey/register-options/route");
const passkeyRegister = await import("../app/api/auth/passkey/register/route");
const passkeySignup = await import("../app/api/auth/passkey/signup/route");
const walletRoute = await import("../app/api/auth/link/wallet/route");
const codesRoute = await import("../app/api/auth/recovery-codes/route");
const googleStart = await import("../app/api/auth/oidc/[provider]/start/route");
const googleCallback = await import("../app/api/auth/oidc/[provider]/callback/route");
const { newOidcState, providerSubjectHash, recordOidcState, signOidcState } = await import("../lib/oidc");

// Stand-in for Google: discovery, token exchange and signing keys.
const ISSUER = "https://accounts.google.com";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k", alg: "RS256", use: "sig" };
let idToken = "";
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes(".well-known")) {
    return Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/certs` });
  }
  if (url === `${ISSUER}/token`) return Response.json({ access_token: "a", id_token: idToken, token_type: "Bearer" });
  if (url === `${ISSUER}/certs`) return Response.json({ keys: [jwk] });
  throw new Error(`unexpected request: ${url}`);
}) as typeof fetch;

const ORIGIN = "http://localhost:3000";
const ID = "identity_test";
const WALLET = "0x1234567890abcdef1234567890abcdef12345678";
const OTHER_WALLET = "0x00000000000000000000000000000000000000aa";
const MINUTE = 60_000;

let n = 0;
function link(provider: string, subject: string) {
  links.push({
    id: `link-${++n}`, identity_id: ID, provider, provider_subject_hash: hashSubject(subject),
    secret_encrypted: provider === "wallet" ? encryptField(subject) : null, display: null, created_at: new Date(),
  });
  if (provider === "passkey") {
    credentials.push({ credential_id: subject, identity_id: ID, created_at: new Date(), last_used_at: null, transports: null, aaguid: null });
  }
}
async function token(signedInAgo: number, claims: object = {}, issuedAgo = signedInAgo) {
  return session.signSessionToken(
    { address: WALLET, createdAt: Date.now() - signedInAgo, identityId: ID, methods: ["wallet", "google"], ...claims },
    undefined,
    Math.floor((Date.now() - issuedAgo) / 1000),
  );
}
function request(path: string, method: string, body?: unknown) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { origin: ORIGIN, host: "localhost:3000", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function outcome(response: Response) {
  const json = await response.json();
  return json.success ? "ok" : `${response.status} ${json.error.code}`;
}
/** Comes back from Google as `sub`; returns where the user is sent. */
async function googleReturn(sub: string, next?: string): Promise<string> {
  const state = newOidcState("google", next);
  await recordOidcState(state.state);
  idToken = await new SignJWT({ nonce: state.nonce, email_verified: true })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer(ISSUER).setAudience("client").setSubject(sub).setIssuedAt().setExpirationTime("5m")
    .sign(privateKey);
  const res = await googleCallback.GET(
    new NextRequest(`${ORIGIN}/api/auth/oidc/google/callback?code=c&state=${state.state}`, {
      headers: { cookie: `spiral-oidc-state=${signOidcState(state)}` },
    }),
    { params: Promise.resolve({ provider: "google" }) },
  );
  return res.headers.get("location") ?? String(res.status);
}
const unlink = async (provider: string) => outcome(await linkedRoute.DELETE(request(`/api/auth/linked?provider=${provider}`, "DELETE")));
const response = { id: "x", rawId: "x", type: "public-key", response: { clientDataJSON: "x", attestationObject: "x" } };
const add: Record<string, () => Promise<string>> = {
  "passkey options": async () => outcome(await passkeyOptions.POST(request("/api/auth/passkey/register-options", "POST", {}))),
  passkey: async () => outcome(await passkeyRegister.POST(request("/api/auth/passkey/register", "POST", { challenge: "x", response }))),
  wallet: async () => outcome(await walletRoute.POST(request("/api/auth/link/wallet", "POST", { address: OTHER_WALLET }))),
  "recovery codes": async () => outcome(await codesRoute.POST(request("/api/auth/recovery-codes", "POST"))),
};
const REFUSED = "403 RECENT_AUTH_REQUIRED";

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => Promise<void>) {
  links = [];
  credentials = [];
  recoveryCodes = 0;
  watermarks = new Map();
  revoked = new Set();
  revocationsFail = false;
  cookie = "";
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL - ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function equal(actual: unknown, expected: unknown, what: string) {
  if (actual !== expected) throw new Error(`${what}: expected ${String(expected)}, got ${String(actual)}`);
}

await check("changes are refused 15 minutes after signing in", async () => {
  link("wallet", WALLET);
  link("google", "g");
  cookie = await token(16 * MINUTE);
  equal(await unlink("google"), REFUSED, "unlink");
  for (const [method, attempt] of Object.entries(add)) equal(await attempt(), REFUSED, method);
  equal(links.length, 2, "links kept");
});

await check("a new account can add methods and codes without signing in again", async () => {
  link("passkey", "p");
  cookie = await token(14 * MINUTE, { address: "", methods: ["passkey"] });
  equal(await add["passkey options"](), "ok", "passkey options");
  equal(await add.wallet(), "ok", "wallet");
  equal(await add["recovery codes"](), "ok", "recovery codes");
});

await check("adding Google needs a recent sign-in, signing in with it does not", async () => {
  const start = async () => {
    const res = await googleStart.GET(request("/api/auth/oidc/google/start", "GET"), { params: Promise.resolve({ provider: "google" }) });
    return res.headers.get("location") ?? String(res.status);
  };
  link("wallet", WALLET);
  cookie = await token(16 * MINUTE);
  equal(await start(), `${ORIGIN}/auth/account?error=recent_auth`, "not linked");
  link("google", "g");
  equal((await start()).includes("recent_auth"), false, "already linked");
});

await check("coming back from Google: confirming renews the sign-in, linking does not", async () => {
  const signedInAgo = async () => Date.now() - (await session.getSession())!.createdAt;
  link("wallet", WALLET);
  cookie = await token(16 * MINUTE);
  equal(await googleReturn("g", "/auth/account"), `${ORIGIN}/auth/account?error=recent_auth`, "new, old sign-in");
  equal(links.length, 1, "nothing linked");

  cookie = await token(10 * MINUTE);
  equal(await googleReturn("g", "/auth/account"), `${ORIGIN}/auth/account`, "new, recent sign-in");
  equal(links.length, 2, "linked");
  equal((await signedInAgo()) >= 10 * MINUTE, true, "linking kept the sign-in time");

  cookie = await token(16 * MINUTE);
  equal(await googleReturn("g", "/auth/account"), `${ORIGIN}/auth/account`, "already linked");
  equal((await signedInAgo()) < MINUTE, true, "confirming renewed it");

  links.push({ ...links[1], id: "other", identity_id: "identity_other", provider_subject_hash: providerSubjectHash(ISSUER, "someone-else") });
  cookie = await token(16 * MINUTE);
  equal(await googleReturn("someone-else", "/auth/account"), `${ORIGIN}/auth/account?error=provider_taken`, "another account's");
  equal((await session.getSession())?.identityId, ID, "same account as before");
});

await check("Google never sends the user to another site", async () => {
  links.push({ id: "g", identity_id: ID, provider: "google", provider_subject_hash: providerSubjectHash(ISSUER, "g"), secret_encrypted: null, display: null, created_at: new Date() });
  for (const next of ["/\t/other.example", "/\n/other.example", "/x/..//other.example"]) {
    cookie = "";
    const url = new URL(await googleReturn("g", next));
    equal(url.hostname.endsWith("spiralid.com") && url.pathname === "/", true, `${JSON.stringify(next)} -> ${url.href}`);
  }
});

await check("a wallet already linked can still sign, to confirm the user", async () => {
  link("wallet", WALLET);
  cookie = await token(16 * MINUTE);
  equal(await outcome(await walletRoute.POST(request("/api/auth/link/wallet", "POST", { address: WALLET }))), "ok", "nonce");
});

await check("nobody without a working method is asked to sign in again", async () => {
  link("passkey", "lost");
  credentials = [];
  cookie = await token(16 * MINUTE, { address: "" });
  equal(await add["passkey options"](), "ok", "no method left");
  recoveryCodes = 3;
  equal(await add["passkey options"](), REFUSED, "recovery codes left");
});

await check("re-issuing a session keeps the sign-in time; a sign-in renews it", async () => {
  cookie = await token(16 * MINUTE);
  const before = (await session.getSession())?.createdAt;
  await session.createIdentitySession(ID, { address: WALLET, methods: ["wallet"] });
  equal((await session.getSession())?.createdAt, before, "same identity");
  await session.createIdentitySession(ID, { address: WALLET, methods: ["wallet"], signedInAt: Date.now() });
  equal(session.sessionIsRecentlyAuthenticated((await session.getSession())!.createdAt), true, "real sign-in");
  cookie = await token(16 * MINUTE);
  await session.createIdentitySession("identity_other", { methods: ["google"] });
  equal(session.sessionIsRecentlyAuthenticated((await session.getSession())!.createdAt), true, "another identity");
});

await check("rotation counts from the issue time and is not a sign-in", async () => {
  const DAY = 24 * 60 * MINUTE;
  cookie = await token(20 * DAY, {}, 8 * DAY);
  const before = await session.getSession();
  equal(await session.rotateSessionIfDue(), "rotated", "8 days after issue");
  const after = await session.getSession();
  equal(after?.createdAt, before?.createdAt, "sign-in time");
  equal(after!.issuedAt > Date.now() - MINUTE, true, "fresh issue time");
  equal(await session.rotateSessionIfDue(), "current", "right after rotating");
});

await check("unlinking the wallet ends every other session and cleans this one", async () => {
  link("wallet", WALLET);
  link("google", "g");
  const elsewhere = [
    await token(MINUTE),
    await token(0),
    await token(MINUTE, { address: "" }),
    await token(MINUTE, { identityId: undefined, methods: ["wallet"] }),
  ];
  const old = (cookie = await token(MINUTE));
  equal(await unlink("wallet"), "ok", "unlink");
  const here = await session.getSession();
  equal(here?.identityId, ID, "still signed in here");
  equal(here?.address, "", "wallet address");
  equal(here?.methods?.join(), "google", "methods");
  const fresh = cookie;
  for (const [index, other] of [...elsewhere, old].entries()) {
    cookie = other;
    equal(await session.getSession(), null, `other session ${index}`);
  }
  cookie = fresh;
  equal((await session.getSession())?.identityId, ID, "fresh session still valid");
});

await check("unlinking Google or passkeys ends other sessions and keeps the wallet", async () => {
  for (const provider of ["google", "passkey"]) {
    links = [];
    link("wallet", WALLET);
    link(provider, "x");
    watermarks = new Map();
    const other = await token(MINUTE);
    cookie = await token(MINUTE);
    equal(await unlink(provider), "ok", provider);
    const here = await session.getSession();
    equal(here?.address, WALLET, `${provider}: wallet`);
    equal(here?.methods?.join(), "wallet", `${provider}: methods`);
    cookie = other;
    equal(await session.getSession(), null, `${provider}: other session`);
  }
});

await check("a refused unlink ends no session", async () => {
  link("wallet", WALLET);
  cookie = await token(MINUTE);
  equal(await unlink("wallet"), "400 LAST_LOGIN_METHOD", "last method");
  equal(watermarks.size, 0, "watermarks");
});

await check("sessions that could not be ended are reported", async () => {
  link("wallet", WALLET);
  link("google", "g");
  cookie = await token(MINUTE);
  revocationsFail = true;
  equal(await unlink("google"), "503 REVOKE_UNAVAILABLE", "unlink");
});

await check("the sign-up route never changes an existing account", async () => {
  link("google", "g");
  cookie = await token(MINUTE);
  const body = { identityId: ID, challenge: "x", response };
  equal(await outcome(await passkeySignup.POST(request("/api/auth/passkey/signup", "POST", body))), "409 ACCOUNT_EXISTS", "sign-up");
});

await check("return addresses stay on this site", async () => {
  for (const path of ["/dashboard", "/dashboard#security", "/pt-BR/auth/account", "/verify?next=%2Fdiscord%2Flink%3Fcode%3Dabc"]) {
    equal(safeLocalPath(path), path, path);
  }
  for (const path of [
    "https://other.example", "//other.example", "/\\other.example", "/\t/other.example", "/\n/other.example", "/\r/other.example",
    "/.//other.example", "/x/..//other.example", "/%2e//other.example", "/pt-BR//other.example", " /dashboard", "dashboard",
    "/api/auth/logout", "/x/../api/auth/logout", "/pt-BR/api/auth/logout", "", null, undefined,
  ]) {
    equal(safeLocalPath(path), undefined, JSON.stringify(path) ?? "undefined");
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
