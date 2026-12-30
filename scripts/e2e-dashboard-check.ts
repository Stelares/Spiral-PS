/**
 * Dashboard end-to-end checks with a throwaway wallet (no funds):
 * sign-in, session, handle valid/invalid, visibility toggle, score
 * recheck, public API, logout. Leaves the test pass private with no
 * handle. They write rows, so they run against a local server unless
 * another host is allowed on purpose (scripts/write-target.ts).
 * Run: bun scripts/e2e-dashboard-check.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { requireWriteTarget } from "./write-target";

const BASE = requireWriteTarget();
const account = privateKeyToAccount(generatePrivateKey());
const address = account.address.toLowerCase();
const handle = `dash_${Math.random().toString(36).slice(2, 10)}`;
console.log("test wallet", `${address.slice(0, 6)}…${address.slice(-4)}`, "handle", handle);

let cookie = "";
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Origin: BASE,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => null) };
}

let passed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

// Sign in (nonce -> signature -> session cookie)
const nonce = await call("POST", "/api/auth/nonce", { address });
check("nonce issued", nonce.status === 200 && Boolean(nonce.json?.data?.message));
const signature = await account.signMessage({ message: nonce.json.data.message });
const verify = await call("POST", "/api/auth/verify", { address, signature, method: "personal" });
check("verify + session", verify.status === 200 && Boolean(cookie), `status=${verify.status}`);
const passId = verify.json?.data?.pass?.id as string;

// Dashboard session payload
const session = await call("GET", "/api/auth/session");
check(
  "session has pass + txCount + breakdown + timestamps",
  session.status === 200 &&
    session.json?.data?.pass?.id === passId &&
    typeof session.json?.data?.pass?.txCount === "number" &&
    Array.isArray(session.json?.data?.pass?.breakdown) &&
    session.json.data.pass.breakdown.length === 6 &&
    session.json.data.pass.checkedNetworks >= 4 &&
    Boolean(session.json?.data?.session?.createdAt),
  `txCount=${session.json?.data?.pass?.txCount} score=${session.json?.data?.pass?.score} checked=${session.json?.data?.pass?.checkedNetworks}`,
);
const me = await call("GET", "/api/auth/me");
check(
  "header session masked, no full address",
  me.status === 200 &&
    typeof me.json?.data?.session?.maskedWallet === "string" &&
    !JSON.stringify(me.json).includes(address),
  `masked=${me.json?.data?.session?.maskedWallet}`,
);
check(
  "fresh wallet below seal",
  session.json?.data?.pass?.score < 0.5 && session.json?.data?.pass?.isVerified === false,
  `score=${session.json?.data?.pass?.score}`,
);

// Handle: invalid rejected, valid saved
const badHandle = await call("POST", "/api/pass", { handle: "AB!" });
check("invalid handle rejected", badHandle.status === 400, `status=${badHandle.status}`);
const reserved = await call("POST", "/api/pass", { handle: "dashboard" });
check("reserved handle rejected", reserved.status === 400, `status=${reserved.status}`);
const goodHandle = await call("POST", "/api/pass", { handle });
check("valid handle saved", goodHandle.status === 200 && goodHandle.json?.data?.handle === handle);

// Short code assigned, canonical path is the handle
const shortCode = session.json?.data?.pass?.shortCode as string;
check(
  "short code assigned (8 base62)",
  typeof shortCode === "string" && /^[0-9a-zA-Z]{8}$/.test(shortCode),
  `path=${session.json?.data?.pass?.path}`,
);

// Private by default: public page/API 404 on handle, short and legacy links
for (const path of [`/@${handle}`, `/p/${shortCode}`, `/pass/${passId}`, `/api/verify/${handle}`, `/api/verify/${shortCode}`]) {
  const res = await fetch(BASE + path, { redirect: "manual" });
  check(`private 404 ${path}`, res.status === 404, `status=${res.status}`);
}

// Recheck score (server-side)
const recheck = await call("POST", "/api/pass/recheck", {});
check(
  "recheck score + breakdown",
  recheck.status === 200 &&
    typeof recheck.json?.data?.txCount === "number" &&
    Array.isArray(recheck.json?.data?.breakdown) &&
    recheck.json.data.breakdown.length === 6,
  `status=${recheck.status} score=${recheck.json?.data?.score}`,
);
const recheckAnon = await fetch(BASE + "/api/pass/recheck", {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE },
  body: "{}",
});
check("recheck requires session", recheckAnon.status === 401, `status=${recheckAnon.status}`);

// Make public: page + API + badge visible on short and handle links
const makePublic = await call("POST", "/api/pass", { public: true });
check("make public", makePublic.status === 200 && makePublic.json?.data?.isPublic === true);
for (const path of [`/@${handle}`, `/p/${shortCode}`, `/api/verify/${handle}`, `/api/verify/${shortCode}`, `/p/${shortCode}/badge`, `/pass/${passId}/badge`]) {
  const res = await fetch(BASE + path);
  check(`public 200 ${path}`, res.status === 200, `status=${res.status}`);
}
// Legacy long link redirects to the canonical short/handle link
const legacy = await fetch(BASE + `/pass/${passId}`, { redirect: "manual" });
check(
  "legacy link redirects to canonical",
  [307, 308].includes(legacy.status) &&
    (legacy.headers.get("location") ?? "").includes(`/@${handle}`),
  `status=${legacy.status} location=${legacy.headers.get("location")}`,
);
// QR/share URL on the public page is the short canonical link, not the long id
const publicHtml = await (await fetch(BASE + `/p/${shortCode}`)).text();
check(
  "public page shares short link, not long id",
  publicHtml.includes(`spiralid.com/@${handle}`) && !publicHtml.includes(passId),
);

// API keys: create (shown once), use, list usage, revoke, then 401
const createdKey = await call("POST", "/api/api-keys", { name: "e2e test key" });
const apiKey = createdKey.json?.data?.key as string;
const apiKeyId = createdKey.json?.data?.apiKey?.id as string;
check(
  "api key created with prefix",
  createdKey.status === 201 &&
    typeof apiKey === "string" &&
    apiKey.startsWith("spiral_live_") &&
    createdKey.json?.data?.apiKey?.prefix?.startsWith("spiral_live_"),
  `status=${createdKey.status}`,
);
const withKey = await fetch(BASE + "/api/verify/demo", {
  headers: { Authorization: `Bearer ${apiKey}` },
});
check("api call with key 200", withKey.status === 200, `status=${withKey.status}`);
const withKeyHeader = await fetch(BASE + "/api/verify/demo", {
  headers: { "x-api-key": apiKey },
});
check("api call with x-api-key 200", withKeyHeader.status === 200, `status=${withKeyHeader.status}`);
const badKey = await fetch(BASE + "/api/verify/demo", {
  headers: { Authorization: "Bearer spiral_live_invalidinvalidinvalid" },
});
check("invalid key 401", badKey.status === 401, `status=${badKey.status}`);
const keyList = await call("GET", "/api/api-keys");
const listed = (keyList.json?.data?.keys ?? []).find((k: { id: string }) => k.id === apiKeyId);
check(
  "key listed with real usage, no full key",
  Boolean(listed) && listed.useCount >= 2 && !JSON.stringify(keyList.json).includes(apiKey),
  `useCount=${listed?.useCount}`,
);

// Another wallet cannot see or revoke this key
const other = privateKeyToAccount(generatePrivateKey());
const otherAddress = other.address.toLowerCase();
let otherCookie = "";
async function otherCall(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Origin: BASE,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(otherCookie ? { Cookie: otherCookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) otherCookie = setCookie.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => null) };
}
const otherNonce = await otherCall("POST", "/api/auth/nonce", { address: otherAddress });
const otherSig = await other.signMessage({ message: otherNonce.json.data.message });
await otherCall("POST", "/api/auth/verify", { address: otherAddress, signature: otherSig, method: "personal" });
const otherKeys = await otherCall("GET", "/api/api-keys");
check(
  "other wallet sees no keys",
  otherKeys.status === 200 && (otherKeys.json?.data?.keys ?? []).length === 0,
);
const otherRevoke = await otherCall("POST", "/api/api-keys/revoke", { id: apiKeyId });
check("other wallet cannot revoke", otherRevoke.status === 404, `status=${otherRevoke.status}`);
await otherCall("POST", "/api/auth/logout", {});

// Revoke own key: immediate 401 afterwards
const revoke = await call("POST", "/api/api-keys/revoke", { id: apiKeyId });
check("key revoked", revoke.status === 200);
const afterRevoke = await fetch(BASE + "/api/verify/demo", {
  headers: { Authorization: `Bearer ${apiKey}` },
});
check("revoked key 401", afterRevoke.status === 401, `status=${afterRevoke.status}`);

// Signed credential: issue for an audience, verify offline via JWKS,
// payload must reveal no wallet/pass id/exact score; wrong audience fails
const cred = await call("POST", "/api/pass/credential", { audience: "e2e-community" });
const credential = cred.json?.data?.credential as string;
check(
  "credential issued",
  cred.status === 201 && typeof credential === "string" && credential.split(".").length === 3,
  `status=${cred.status} band=${cred.json?.data?.scoreBand}`,
);
const credPayload = JSON.parse(Buffer.from(credential.split(".")[1], "base64url").toString("utf8"));
check(
  "credential reveals no wallet/pass id",
  !JSON.stringify(credPayload).includes(address) && !JSON.stringify(credPayload).includes(passId),
);
const jwksRes = await fetch(BASE + "/.well-known/jwks.json");
const jwks = await jwksRes.json().catch(() => null);
check(
  "jwks public key published",
  jwksRes.status === 200 && Array.isArray(jwks?.keys) && jwks.keys.length >= 1 && !("d" in jwks.keys[0]),
);
const { createLocalJWKSet, jwtVerify } = await import("jose");
const verifiedCred = await jwtVerify(credential, createLocalJWKSet(jwks), {
  issuer: BASE,
  audience: "e2e-community",
  algorithms: ["EdDSA"],
}).catch(() => null);
check(
  "credential verifies offline via jwks",
  Boolean(verifiedCred) && typeof verifiedCred?.payload?.sub === "string",
);
const wrongAud = await jwtVerify(credential, createLocalJWKSet(jwks), {
  issuer: BASE,
  audience: "other-community",
  algorithms: ["EdDSA"],
}).catch(() => null);
check("credential wrong audience rejected", wrongAud === null);
const credAnon = await fetch(BASE + "/api/pass/credential", {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE },
  body: "{}",
});
check("credential requires session", credAnon.status === 401, `status=${credAnon.status}`);

// Back to private + remove handle (leave no public trace of the test wallet)
const makePrivate = await call("POST", "/api/pass", { public: false });
check("make private again", makePrivate.status === 200 && makePrivate.json?.data?.isPublic === false);
const removeHandle = await call("POST", "/api/pass", { handle: null });
check("handle removed", removeHandle.status === 200 && removeHandle.json?.data?.handle === null);

// Audit fixes: CSRF requires Origin, oversized body is 413, demo flag +
// rate-limit headers on the public API
const noOrigin = await fetch(BASE + "/api/pass", {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ public: false }),
});
check("POST without Origin rejected (CSRF)", noOrigin.status === 403, `status=${noOrigin.status}`);
const oversized = await fetch(BASE + "/api/pass", {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE, Cookie: cookie },
  body: JSON.stringify({ pad: "x".repeat(20_000) }),
});
check("oversized body 413", oversized.status === 413, `status=${oversized.status}`);
const demoRes = await fetch(BASE + "/api/verify/demo");
const demoJson = await demoRes.json().catch(() => null);
check(
  "demo flagged + rate-limit headers",
  demoRes.status === 200 && demoJson?.data?.demo === true &&
    Boolean(demoRes.headers.get("ratelimit-limit")) &&
    Boolean(demoRes.headers.get("ratelimit-remaining")),
  `demo=${demoJson?.data?.demo} limit=${demoRes.headers.get("ratelimit-limit")}`,
);

// Logout clears the session AND revokes the token server-side
const cookieBeforeLogout = cookie;
const logout = await call("POST", "/api/auth/logout", {});
check("logout", logout.status === 200);
const afterLogout = await call("GET", "/api/auth/session");
check("session gone after logout", afterLogout.json?.data?.session === null);
const meAfter = await call("GET", "/api/auth/me");
check("header session gone after logout", meAfter.json?.data?.session === null);
const reuseOld = await fetch(BASE + "/api/auth/session", {
  headers: { Cookie: cookieBeforeLogout },
});
const reuseJson = await reuseOld.json().catch(() => null);
check(
  "old token revoked after logout",
  reuseJson?.data?.session === null,
  `status=${reuseOld.status}`,
);

console.log(`\n${passed} dashboard e2e checks passed`);
