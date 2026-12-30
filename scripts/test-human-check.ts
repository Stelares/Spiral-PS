/**
 * Tests for the Cloudflare Turnstile human check (review T10–T15).
 *
 * Two layers, kept separate and labelled:
 *
 * 1. MOCKED unit coverage (always runs): `verifyTurnstileToken` is
 *    exercised with a stubbed fetch — a stubbed vendor reply is NOT a
 *    live proof, only proof that the validation logic (success,
 *    hostname, action, token age, vendor failure) behaves correctly.
 *    The configured-path tests (a real token passing against
 *    Cloudflare) are NOT proven here: there are no Turnstile keys in
 *    this environment, and no vendor response is faked into a "live"
 *    pass.
 *
 * 2. LIVE fail-closed checks (HUMAN_CHECK_LIVE_TEST=1): boots the
 *    built server (`next start`, no Turnstile keys) and proves over
 *    HTTP that GET reports configured:false, POST without a session
 *    is 401, and POST with a valid session is 503
 *    HUMAN_CHECK_UNAVAILABLE — never a fake pass. Requires a current
 *    build (`bun run build` first).
 *
 * 3. DB integration (RUN_HUMAN_CHECK_DB_TESTS=1): nonce issue/consume,
 *    token claim/replay and the verification-row write against a real
 *    Postgres (DATABASE_URL). Writes throwaway rows for one synthetic
 *    identity and deletes them after. Never point it at production
 *    without the cleanup script (scripts/cleanup-test-rows.sql).
 *
 * Run: bun scripts/test-human-check.ts
 *      HUMAN_CHECK_LIVE_TEST=1 bun scripts/test-human-check.ts
 *      RUN_HUMAN_CHECK_DB_TESTS=1 bun scripts/test-human-check.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  HUMAN_CHECK_ACTION,
  TURNSTILE_TOKEN_MAX_AGE_MS,
  isHumanCheckConfigured,
  verifyTurnstileToken,
} from "../lib/turnstile";
import {
  HUMAN_CHECK_VALIDITY_DAYS,
  hashHumanCheckNonce,
  hashTurnstileToken,
  humanCheckStateFromRows,
} from "../lib/verification";
import { HUMAN_CHECK_IDENTITY_DAY_LIMIT, HUMAN_CHECK_IDENTITY_HOUR_LIMIT } from "../lib/turnstile";
import { signSessionToken } from "../lib/session";

// The test must prove the fail-closed path: make sure no Turnstile
// keys leak in from the shell.
delete process.env.TURNSTILE_SECRET_KEY;
delete process.env.TURNSTILE_SITE_KEY;

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}`);
  }
}

const NOW = Date.now();
const FRESH_TS = new Date(NOW - 60_000).toISOString();
const OLD_TS = new Date(NOW - TURNSTILE_TOKEN_MAX_AGE_MS - 60_000).toISOString();

function stubFetch(body: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
}

function throwingFetch(): typeof fetch {
  return (async () => {
    throw new Error("vendor down");
  }) as unknown as typeof fetch;
}

// --- T10 (mocked): a valid vendor reply passes ------------------------------
{
  const result = await verifyTurnstileToken("token-valid", {
    secret: "test-secret",
    fetchImpl: stubFetch({
      success: true,
      hostname: "spiralid.com",
      action: HUMAN_CHECK_ACTION,
      challenge_ts: FRESH_TS,
    }),
    nowMs: NOW,
  });
  check("T10 [mocked] valid token passes (spiralid.com, fresh, right action)", result.ok === true);
}
{
  const result = await verifyTurnstileToken("token-valid-app", {
    secret: "test-secret",
    fetchImpl: stubFetch({
      success: true,
      hostname: "app.spiralid.com",
      action: HUMAN_CHECK_ACTION,
      challenge_ts: FRESH_TS,
    }),
    nowMs: NOW,
  });
  check("T10 [mocked] valid token passes on app.spiralid.com", result.ok === true);
}

{
  const resultFor = (hostname: string) =>
    verifyTurnstileToken("token-host-list", {
      secret: "test-secret",
      fetchImpl: stubFetch({ success: true, hostname, action: HUMAN_CHECK_ACTION, challenge_ts: FRESH_TS }),
      nowMs: NOW,
    });
  check("T10 [mocked] valid token passes on www.spiralid.com", (await resultFor("www.spiralid.com")).ok === true);
  for (const hostname of [
    "docs.spiralid.com",
    "www.app.spiralid.com",
    "wwwspiralid.com",
    "www.spiralid.com.example.com",
    "example-spiralid.com",
    "",
  ]) {
    const result = await resultFor(hostname);
    check(`T12 [mocked] token from "${hostname}" rejected`, !result.ok && result.error === "wrong-hostname");
  }
}

// --- T12 (mocked): fake / expired / wrong-hostname / wrong-action ----------
{
  const fake = await verifyTurnstileToken("token-fake", {
    secret: "test-secret",
    fetchImpl: stubFetch({ success: false, "error-codes": ["invalid-input-response"] }),
    nowMs: NOW,
  });
  check("T12 [mocked] fake token (success:false) rejected", !fake.ok && fake.error === "invalid-token");
  const expired = await verifyTurnstileToken("token-old", {
    secret: "test-secret",
    fetchImpl: stubFetch({
      success: true,
      hostname: "spiralid.com",
      action: HUMAN_CHECK_ACTION,
      challenge_ts: OLD_TS,
    }),
    nowMs: NOW,
  });
  check("T12 [mocked] expired token (challenge_ts too old) rejected", !expired.ok && expired.error === "expired-token");
  const wrongHost = await verifyTurnstileToken("token-host", {
    secret: "test-secret",
    fetchImpl: stubFetch({
      success: true,
      hostname: "evil.example.com",
      action: HUMAN_CHECK_ACTION,
      challenge_ts: FRESH_TS,
    }),
    nowMs: NOW,
  });
  check("T12 [mocked] wrong-hostname token rejected", !wrongHost.ok && wrongHost.error === "wrong-hostname");
  const wrongAction = await verifyTurnstileToken("token-action", {
    secret: "test-secret",
    fetchImpl: stubFetch({
      success: true,
      hostname: "spiralid.com",
      action: "login",
      challenge_ts: FRESH_TS,
    }),
    nowMs: NOW,
  });
  check("T12 [mocked] wrong-action token rejected", !wrongAction.ok && wrongAction.error === "wrong-action");
  const noTs = await verifyTurnstileToken("token-nots", {
    secret: "test-secret",
    fetchImpl: stubFetch({ success: true, hostname: "spiralid.com", action: HUMAN_CHECK_ACTION }),
    nowMs: NOW,
  });
  check("T12 [mocked] token without challenge_ts rejected", !noTs.ok && noTs.error === "expired-token");
}

// --- T14 (mocked): vendor outage fails closed -------------------------------
{
  const down = await verifyTurnstileToken("token-any", {
    secret: "test-secret",
    fetchImpl: throwingFetch(),
    nowMs: NOW,
  });
  check("T14 [mocked] vendor fetch throwing fails closed (vendor-error)", !down.ok && down.error === "vendor-error");
  const http500 = await verifyTurnstileToken("token-any", {
    secret: "test-secret",
    fetchImpl: stubFetch({ success: false }, 500),
    nowMs: NOW,
  });
  check("T14 [mocked] vendor HTTP 500 fails closed", !http500.ok && http500.error === "invalid-token");
  const noSecret = await verifyTurnstileToken("token-any", {
    secret: "",
    fetchImpl: stubFetch({ success: true, hostname: "spiralid.com", challenge_ts: FRESH_TS }),
    nowMs: NOW,
  });
  check("T14 [mocked] missing secret never verifies", !noSecret.ok);
}

// --- Fail closed without keys -----------------------------------------------
check("fail-closed: not configured without TURNSTILE_* keys", isHumanCheckConfigured() === false);
check("fail-closed: validity is 30 days", HUMAN_CHECK_VALIDITY_DAYS === 30);
check("rate limits: 5 attempts/hour, 10/day per identity", HUMAN_CHECK_IDENTITY_HOUR_LIMIT === 5 && HUMAN_CHECK_IDENTITY_DAY_LIMIT === 10);

// --- T11 (pure): token-hash single-use support ------------------------------
{
  const a = hashTurnstileToken("token-abc");
  const b = hashTurnstileToken("token-abc");
  const c = hashTurnstileToken("token-abd");
  check("T11 [pure] token hash is deterministic", a === b && a.length === 64);
  check("T11 [pure] different tokens hash differently", a !== c);
  check("T11 [pure] raw token is not the stored value", a !== "token-abc");
  const n1 = hashHumanCheckNonce("nonce-1");
  const n2 = hashHumanCheckNonce("nonce-1");
  check("T11 [pure] nonce hash is deterministic and hashed-only", n1 === n2 && n1 !== "nonce-1");
}

// --- T15 (pure): expiry fallback --------------------------------------------
{
  const valid = humanCheckStateFromRows(
    [{ method: "antibot", status: "passed", passedAt: new Date(NOW - 1000).toISOString(), expiresAt: new Date(NOW + 30 * 86400_000).toISOString() }],
    NOW,
  );
  check("T15 [pure] unexpired check reads as passed", valid.humanCheckPassed === true);
  const expired = humanCheckStateFromRows(
    [{ method: "antibot", status: "passed", passedAt: new Date(NOW - 40 * 86400_000).toISOString(), expiresAt: new Date(NOW - 10 * 86400_000).toISOString() }],
    NOW,
  );
  check("T15 [pure] expired check falls back to not-passed (never auto-extended)", expired.humanCheckPassed === false);
  const revoked = humanCheckStateFromRows(
    [{ method: "antibot", status: "revoked", passedAt: new Date(NOW - 1000).toISOString(), expiresAt: new Date(NOW + 30 * 86400_000).toISOString() }],
    NOW,
  );
  check("T15 [pure] revoked check reads as not-passed", revoked.humanCheckPassed === false);
  const none = humanCheckStateFromRows([], NOW);
  check("T15 [pure] no rows reads as not-passed", none.humanCheckPassed === false);
  const latestWins = humanCheckStateFromRows(
    [
      { method: "antibot", status: "passed", passedAt: new Date(NOW - 40 * 86400_000).toISOString(), expiresAt: new Date(NOW - 10 * 86400_000).toISOString() },
      { method: "antibot", status: "passed", passedAt: new Date(NOW - 1000).toISOString(), expiresAt: new Date(NOW + 30 * 86400_000).toISOString() },
    ],
    NOW,
  );
  check("T15 [pure] latest row wins over an expired older one", latestWins.humanCheckPassed === true);
}

// --- LIVE siteverify (gated) ------------------------------------------------
// RUN_TURNSTILE_SITEVERIFY_TEST=1: calls the REAL Cloudflare
// siteverify endpoint with Cloudflare's PUBLIC documented test keys
// — never the production keys, which live only in Vercel and are
// never read here. The "always passes" test key answers success:true
// with hostname "example.com" and no action, so the real validator
// must answer wrong-hostname: that proves the live round-trip, the
// response parsing, the challenge_ts freshness check and the
// hostname enforcement, with no stubbed fetch anywhere. The full
// ok:true path needs a real widget token from a browser on
// spiralid.com and is NOT proven here.
if (process.env.RUN_TURNSTILE_SITEVERIFY_TEST === "1") {
  // Public dummy from Cloudflare's testing docs — not a real secret.
  const TEST_PASS_SECRET = "1x0000000000000000000000000000000AA";
  const livePass = await verifyTurnstileToken("XXXX.DUMMY.TOKEN", {
    secret: TEST_PASS_SECRET,
  });
  check(
    "LIVE siteverify: test key round-trips, hostname enforced (wrong-hostname, not vendor-error)",
    !livePass.ok && livePass.error === "wrong-hostname",
  );
  const liveBadSecret = await verifyTurnstileToken("XXXX.DUMMY.TOKEN", {
    secret: "0x0000000000000000000000000000000AA",
  });
  check(
    "LIVE siteverify: invalid secret rejected live (invalid-token)",
    !liveBadSecret.ok && liveBadSecret.error === "invalid-token",
  );
  // The secret is read from process.env at call time (runtime), not
  // baked in at build time: setting it here must make the no-opts
  // call reach the vendor the same way.
  process.env.TURNSTILE_SECRET_KEY = TEST_PASS_SECRET;
  const liveEnvSecret = await verifyTurnstileToken("XXXX.DUMMY.TOKEN");
  check(
    "LIVE siteverify: secret read from process.env at call time",
    !liveEnvSecret.ok && liveEnvSecret.error === "wrong-hostname",
  );
  delete process.env.TURNSTILE_SECRET_KEY;
  check(
    "LIVE siteverify: no secret in env fails closed without a vendor call",
    (await verifyTurnstileToken("XXXX.DUMMY.TOKEN")).ok === false,
  );
} else {
  console.log(
    "skip - LIVE siteverify (set RUN_TURNSTILE_SITEVERIFY_TEST=1; uses Cloudflare's public test keys only, never production keys)",
  );
}

// --- LIVE fail-closed (no keys) over HTTP -----------------------------------
if (process.env.HUMAN_CHECK_LIVE_TEST === "1") {
  const port = 3101;
  const secret = new TextEncoder().encode("test-human-check-session-secret");
  const token = await signSessionToken(
    { address: "", createdAt: Date.now(), identityId: "identity_test_live", methods: ["google"] },
    secret,
  );
  const server: ChildProcess = spawn(
    "bun",
    ["run", "start", "--", "-p", String(port)],
    {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, SESSION_SECRET: "test-human-check-session-secret", PORT: String(port) },
      stdio: "ignore",
    },
  );
  const base = `http://127.0.0.1:${port}`;
  try {
    // Wait for the server to answer (max ~30s).
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try {
        const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (res.ok) up = true;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    check("LIVE no-keys: built server answers /api/health", up);
    if (up) {
      const getRes = await fetch(`${base}/api/auth/human-check`, { cache: "no-store" });
      const getJson = (await getRes.json().catch(() => null)) as { success?: boolean; data?: { configured?: boolean; siteKey?: string | null } } | null;
      check("LIVE no-keys: GET reports configured:false, no site key", getRes.ok && getJson?.data?.configured === false && getJson?.data?.siteKey === null);
      const noSession = await fetch(`${base}/api/auth/human-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ turnstileToken: "x" }),
      });
      const noSessionJson = (await noSession.json().catch(() => null)) as { error?: { code?: string } } | null;
      check("T13 LIVE no-keys: POST without a session is 401", noSession.status === 401);
      const withSession = await fetch(`${base}/api/auth/human-check`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: base,
          Cookie: `spiral-session=${token}`,
        },
        body: JSON.stringify({ turnstileToken: "x" }),
      });
      const withSessionJson = (await withSession.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      check(
        "LIVE no-keys: POST with a valid identity session is 503 HUMAN_CHECK_UNAVAILABLE (fail closed, no fake pass)",
        withSession.status === 503 && withSessionJson?.error?.code === "HUMAN_CHECK_UNAVAILABLE",
      );
      void noSessionJson;
    }
  } finally {
    server.kill("SIGTERM");
  }
} else {
  console.log("skip - LIVE fail-closed HTTP checks (set HUMAN_CHECK_LIVE_TEST=1 to run them against a current build)");
}

// --- DB integration (gated) --------------------------------------------------
if (process.env.RUN_HUMAN_CHECK_DB_TESTS === "1") {
  const { getDb } = await import("../lib/db");
  const {
    claimHumanCheckToken,
    consumeHumanCheckNonce,
    ensureVerificationSchema,
    getCurrentHumanCheck,
    isHumanCheckTokenReplay,
    issueHumanCheckNonce,
    recordVerification,
  } = await import("../lib/verification");
  const db = getDb();
  if (!db) {
    console.log("skip - db integration (no DATABASE_URL configured)");
  } else {
    const testIdentity = `identity_test_hc_${Date.now()}`;
    await db.query("INSERT INTO v2_identities (id) VALUES ($1)", [testIdentity]);
    await ensureVerificationSchema();
    const nonce = await issueHumanCheckNonce(testIdentity);
    check("db: nonce issued", typeof nonce === "string" && nonce.length > 0);
    check("db: nonce consumed once (single-use)", (await consumeHumanCheckNonce(testIdentity, nonce)) === true);
    check("db: nonce replay rejected", (await consumeHumanCheckNonce(testIdentity, nonce)) === false);
    const tokenHash = hashTurnstileToken("token-db-replay");
    check("db: fresh token is not a replay", (await isHumanCheckTokenReplay(tokenHash)) === false);
    check("db: token claimed once", (await claimHumanCheckToken(tokenHash, testIdentity)) === true);
    check("T11 db: replayed token detected", (await isHumanCheckTokenReplay(tokenHash)) === true);
    check("T11 db: concurrent claim loses the race", (await claimHumanCheckToken(tokenHash, testIdentity)) === false);
    const row = await recordVerification(testIdentity, {
      method: "antibot",
      provider: "turnstile",
      evidence: { hostname: "spiralid.com" },
      expiresAt: new Date(Date.now() + 30 * 86400_000),
    });
    check("T10 db: verification row written (antibot/turnstile, 30d expiry)", row.method === "antibot" && row.provider === "turnstile" && !!row.expiresAt);
    const state = await getCurrentHumanCheck(testIdentity);
    check("T10 db: current state reads as passed", state.humanCheckPassed === true);
    // Cleanup: throwaway identity + its rows.
    await db.query("DELETE FROM v2_human_check_tokens WHERE identity_id = $1", [testIdentity]);
    await db.query("DELETE FROM v2_verifications WHERE identity_id = $1", [testIdentity]);
    await db.query("DELETE FROM v2_identities WHERE id = $1", [testIdentity]);
    console.log("ok - db: test rows cleaned up");
  }
} else {
  console.log("skip - db integration (set RUN_HUMAN_CHECK_DB_TESTS=1 to run it)");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
