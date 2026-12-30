#!/usr/bin/env bun
/**
 * Spiral Connect consent and refresh checks, through the real route
 * handlers. No database and no network: the in-memory Connect store,
 * a stubbed cookie jar and an injected state reader.
 *
 * - The grant is exactly what was left ticked; nothing ticked means
 *   openid only, in the code, the tokens, the refresh and userinfo.
 * - A refresh carries the person's current state, not the sign-in's.
 * - State that cannot be read does not spend the refresh token.
 * - Tokens stored without an owner keep working, without extension.
 * Run: bun scripts/test-connect-consent.ts
 */
import { mock } from "bun:test";
import { randomBytes } from "node:crypto";
import { decodeJwt } from "jose";
import type { ConnectProfile } from "../lib/connect-server";

process.env.SESSION_SECRET = "test-only-session-secret-not-production";
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";
for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "KV_REST_API_URL",
  "UPSTASH_REDIS_REST_URL",
]) {
  delete process.env[name];
}

let sessionToken = "";
mock.module("next/headers", () => ({
  cookies: async () => ({
    get: () => (sessionToken ? { value: sessionToken } : undefined),
    set: () => undefined,
  }),
  headers: async () => new Headers(),
}));

const { signSessionToken } = await import("../lib/session");
const { codeChallengeS256 } = await import("../lib/connect");
const {
  CONNECT_REFRESH_TOKEN_TTL_SECONDS,
  DEMO_CLIENT_ID,
  __resetConnectStoreForTests,
  demoRedirectUris,
  issueTokens,
  refreshTokens,
} = await import("../lib/connect-server");
const consent = await import("../app/api/connect/consent/route");
const token = await import("../app/api/connect/token/route");
const userinfo = await import("../app/api/connect/userinfo/route");

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed++;
    console.log(`PASS ${name}`);
  } else {
    failed++;
    console.error(`FAIL ${name}`, detail ?? "");
  }
}
async function errorOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

await __resetConnectStoreForTests();
const ORIGIN = "http://localhost:3000";
const IDENTITY_ID = "identity-under-test";
const redirectUri = demoRedirectUris()[0];
const REQUESTED = "openid verified_human basic_verified";
sessionToken = await signSessionToken({
  address: "",
  createdAt: Date.now(),
  identityId: IDENTITY_ID,
  methods: ["google"],
});

interface TokenBody {
  scope: string;
  access_token: string;
  id_token: string;
  refresh_token: string;
  error?: string;
}

async function tokenCall(params: Record<string, string>): Promise<{ status: number; body: TokenBody }> {
  const res = await token.POST(
    new Request(`${ORIGIN}/api/connect/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: DEMO_CLIENT_ID, ...params }),
    }),
  );
  return { status: res.status, body: (await res.json()) as TokenBody };
}

async function signIn(ticked: string[]): Promise<TokenBody> {
  const verifier = randomBytes(32).toString("base64url");
  const form = new URLSearchParams({
    decision: "approve",
    response_type: "code",
    client_id: DEMO_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: REQUESTED,
    state: randomBytes(32).toString("base64url"),
    nonce: randomBytes(32).toString("base64url"),
    code_challenge: codeChallengeS256(verifier),
    code_challenge_method: "S256",
  });
  for (const scope of ticked) form.append("granted_scope", scope);
  const res = await consent.POST(
    new Request(`${ORIGIN}/api/connect/consent`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form,
    }),
  );
  const code = new URL(res.headers.get("location") ?? "http://none").searchParams.get("code");
  if (!code) throw new Error(`consent answered ${res.status} without a code`);
  const exchange = await tokenCall({
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  });
  if (exchange.status !== 200) throw new Error(`token answered ${exchange.status}`);
  return exchange.body;
}

async function userinfoFor(accessToken: string): Promise<Record<string, unknown>> {
  const res = await userinfo.GET(
    new Request(`${ORIGIN}/api/connect/userinfo`, {
      headers: { authorization: `Bearer ${accessToken}` },
    }),
  );
  return (await res.json()) as Record<string, unknown>;
}
const OPTIONAL_CLAIMS = ["verified_human", "basic_verified", "score_band", "preferred_handle"];
const carriesNone = (claims: Record<string, unknown>) => OPTIONAL_CLAIMS.every((key) => !(key in claims));

const verifiedNow: ConnectProfile = {
  verifiedHuman: true,
  basicVerified: true,
  scoreBand: "75-100",
  handle: "current",
  authTime: 1,
};

// --- Nothing ticked ------------------------------------------------
const none = await signIn([]);
check("nothing ticked: the token scope is openid only", none.scope === "openid", none.scope);
check("nothing ticked: no optional claim in the access token", carriesNone(decodeJwt(none.access_token)));
check("nothing ticked: no optional claim in the ID token", carriesNone(decodeJwt(none.id_token)));
check("nothing ticked: userinfo returns sub only", Object.keys(await userinfoFor(none.access_token)).join() === "sub");
const noneRefreshed = await refreshTokens(none.refresh_token, DEMO_CLIENT_ID, undefined, undefined, async () => verifiedNow);
check("nothing ticked: a refresh stays openid only", noneRefreshed.scope === "openid", noneRefreshed.scope);
check("nothing ticked: a refresh adds no claim", carriesNone(decodeJwt(noneRefreshed.access_token)));

// --- Some or all ticked --------------------------------------------
const one = await signIn(["verified_human"]);
check("one ticked: only that permission is granted", one.scope === "openid verified_human", one.scope);
check("one ticked: userinfo has only that claim", !("basic_verified" in (await userinfoFor(one.access_token))));
const all = await signIn(["verified_human", "basic_verified"]);
check("all ticked: everything requested is granted", all.scope === REQUESTED, all.scope);
const unknown = await signIn(["score_band"]);
check("a value that was not requested grants nothing", unknown.scope === "openid", unknown.scope);

// --- Refresh reads current state -----------------------------------
check("at sign-in the person is not verified", decodeJwt(all.access_token).verified_human === false);
const seen: unknown[] = [];
const up = await refreshTokens(all.refresh_token, DEMO_CLIENT_ID, undefined, undefined, async (owner) => {
  seen.push(owner);
  return verifiedNow;
});
check("the refresh asks for the identity that consented", JSON.stringify(seen) === JSON.stringify([{ identityId: IDENTITY_ID }]), seen);
check("refresh shows a newly gained state (access)", decodeJwt(up.access_token).verified_human === true);
check("refresh shows a newly gained state (ID token)", decodeJwt(up.id_token).verified_human === true);
const down = await refreshTokens(up.refresh_token, DEMO_CLIENT_ID, undefined, undefined, async () => ({
  ...verifiedNow,
  verifiedHuman: false,
  basicVerified: false,
}));
check("refresh shows a lost state", decodeJwt(down.access_token).verified_human === false);
check("userinfo follows the refreshed token", (await userinfoFor(down.access_token)).basic_verified === false);

// --- State unavailable ---------------------------------------------
// This process has no database, so the route's own reader cannot answer.
const quiet = console.error;
console.error = () => undefined;
const unavailable = await tokenCall({ grant_type: "refresh_token", refresh_token: down.refresh_token });
console.error = quiet;
check(
  "unreadable state answers 503 temporarily_unavailable",
  unavailable.status === 503 && unavailable.body.error === "temporarily_unavailable",
  unavailable,
);
const retried = await refreshTokens(down.refresh_token, DEMO_CLIENT_ID, undefined, undefined, async () => verifiedNow);
check("the same refresh token works afterwards", decodeJwt(retried.access_token).verified_human === true);
check(
  "an owner that no longer exists is invalid_grant",
  (await errorOf(() => refreshTokens(retried.refresh_token, DEMO_CLIENT_ID, undefined, undefined, async () => null))) === "invalid_grant",
);

// --- Tokens stored before owners existed ---------------------------
const DAY_MS = 86_400_000;
const t0 = Date.now();
const old = await issueTokens({
  subject: "subject-without-owner",
  clientId: DEMO_CLIENT_ID,
  scopes: ["openid", "verified_human"],
  profile: verifiedNow,
  nowMs: t0,
});
const oldNext = await refreshTokens(old.refresh_token, DEMO_CLIENT_ID, undefined, t0 + 20 * DAY_MS);
check("a token without an owner still refreshes", Boolean(oldNext.refresh_token));
check(
  "rotating it does not extend its expiry",
  (await errorOf(() =>
    refreshTokens(oldNext.refresh_token, DEMO_CLIENT_ID, undefined, t0 + CONNECT_REFRESH_TOKEN_TTL_SECONDS * 1000 + 1),
  )) === "invalid_grant",
);

console.log(`\nConnect consent and refresh: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
