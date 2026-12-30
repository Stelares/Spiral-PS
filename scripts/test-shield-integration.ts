/**
 * Spiral Shield — integration tests (Front 3, 2026-12-19).
 *
 * Wires evaluateShield to the real Discord /verify flow (shadow
 * mode) against the fake in-memory DB (scripts/test-fake-db.ts) and
 * a stubbed Discord REST API — no Discord account, no network, no
 * real guild. Same route-level harness as scripts/test-discord.ts
 * (signed interactions, mock.module next/server shim).
 *
 * Proves:
 *  - the audit row is persisted per /verify (append-only log) with
 *    the applicant as a scoped hash — no Discord id, wallet or pass
 *    id in plaintext;
 *  - the counters come from the real sources (plans monthly count +
 *    the audit log itself for velocity);
 *  - SHADOW semantics: a Shield `review` (near-threshold score)
 *    and even a Shield `deny` (hammering applicant) NEVER change
 *    the V1 grant — the role is still granted, the decision is only
 *    observed + logged;
 *  - a dead audit store never fails /verify (best-effort).
 *
 * Run: bun scripts/test-shield-integration.ts
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { mock } from "bun:test";
import { NextResponse } from "next/server";
mock.module("next/server", () => ({
  NextResponse,
  after: (cb: () => unknown) => {
    void Promise.resolve().then(() => cb());
  },
}));
import { installFakeDb } from "./test-fake-db";

// Discord IDs are encrypted at rest, so the fake database needs a key
// to hand back a readable server configuration.
process.env.SESSION_SECRET = "test_shield_integration_secret_only";

const fakeDb = installFakeDb();

const {
  DISCORD_APPLICATION_ID,
} = await import("../lib/discord");
const {
  DEFAULT_SHIELD_RULES,
  evaluateShield,
  recordShieldDecision,
  shieldAttemptCounts,
  shieldApplicantHash,
} = await import("../lib/shield");
const { POST: interactionsPost } = await import("../app/api/discord/interactions/route");

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}

const { publicKey: iPub, privateKey: iPriv } = generateKeyPairSync("ed25519");
const iSpki = iPub.export({ format: "der", type: "spki" });
const iPubHex = iSpki.subarray(iSpki.length - 32).toString("hex");
process.env.DISCORD_PUBLIC_KEY = iPubHex;
process.env.DISCORD_BOT_TOKEN = "test-only-bot-token";

function signInteraction(body: string, ts = String(Math.floor(Date.now() / 1000))): { sig: string; ts: string } {
  return { sig: sign(null, Buffer.from(ts + body), iPriv).toString("hex"), ts };
}

const discordCalls: { method: string; url: string }[] = [];
globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  discordCalls.push({ method, url });
  if (url.includes("/members/") && url.includes("/roles/")) {
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 404 });
}) as typeof fetch;

async function postInteraction(
  payload: Record<string, unknown>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const body = JSON.stringify(payload);
  const { sig, ts } = signInteraction(body);
  const res = await interactionsPost(
    new Request("https://www.spiralid.com/api/discord/interactions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": sig,
        "x-signature-timestamp": ts,
      },
      body,
    }),
  );
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function command(name: string, guildId: string, userId: string): Record<string, unknown> {
  return {
    type: 2,
    id: "1000000000000000001",
    application_id: DISCORD_APPLICATION_ID,
    token: "test-token",
    guild_id: guildId,
    member: { user: { id: userId }, permissions: "0" },
    data: { name },
  };
}

const replyContent = (r: { json: Record<string, unknown> }): string => {
  const data = r.json.data as { content?: string } | undefined;
  return data?.content ?? "";
};

// --- Adapter: applicant hash -----------------------------------------------
const GUILD_A = "111111111111111111";
const USER_A = "100000000000000001";
const USER_B = "100000000000000002";
const hashA = shieldApplicantHash(GUILD_A, USER_A);
check("applicant hash is 64-hex", /^[0-9a-f]{64}$/.test(hashA));
check("applicant hash is deterministic", shieldApplicantHash(GUILD_A, USER_A) === hashA);
check("applicant hash differs per user", shieldApplicantHash(GUILD_A, USER_B) !== hashA);
check("applicant hash differs per guild", shieldApplicantHash("222222222222222222", USER_A) !== hashA);
check("applicant hash never contains the raw id", !hashA.includes(USER_A));

// --- Adapter: no-DB behaviour ----------------------------------------------
check("record with no db returns false", (await recordShieldDecision(null, evaluateShield(
  { legacyScore: 80, seal: "verified-human", method: "wallet", evidenceComplete: true },
  { valueTier: "low", guildId: GUILD_A, grantsThisMonth: 0, attemptsLastHour: 0, guildAttemptsLastHour: 0, guildAttemptsLastDay: 0 },
).audit, hashA)) === false);
const noDbCounts = await shieldAttemptCounts(null, GUILD_A, hashA);
check(
  "counts with no db are zeros",
  noDbCounts.applicantHour === 0 && noDbCounts.guildHour === 0 && noDbCounts.guildDay === 0,
);

// --- Adapter: record + counts from the audit log itself --------------------
const db = fakeDb as unknown as import("pg").Pool;
const baseApplicant = { legacyScore: 80, seal: "verified-human" as const, method: "wallet" as const, evidenceComplete: true, verificationFresh: true };
const baseContext = { valueTier: "low" as const, guildId: GUILD_A, grantsThisMonth: 0, attemptsLastHour: 0, guildAttemptsLastHour: 0, guildAttemptsLastDay: 0 };
for (let i = 0; i < 3; i++) {
  const r = evaluateShield(baseApplicant, baseContext);
  check(`seed row ${i + 1} for user A records`, await recordShieldDecision(db, r.audit, hashA));
}
const hashB = shieldApplicantHash(GUILD_A, USER_B);
check(
  "seed row for user B records",
  await recordShieldDecision(db, evaluateShield(baseApplicant, baseContext).audit, hashB),
);
// One stale row (25h ago): inside no window — it must not count.
const old = evaluateShield(baseApplicant, baseContext, DEFAULT_SHIELD_RULES, new Date(Date.now() - 25 * 60 * 60_000));
check("stale seed row records", await recordShieldDecision(db, old.audit, hashA));
const countsA = await shieldAttemptCounts(db, GUILD_A, hashA);
check("applicant hour counts only recent rows for that applicant", countsA.applicantHour === 3, `got ${countsA.applicantHour}`);
check("guild hour counts all recent rows in the guild", countsA.guildHour === 4, `got ${countsA.guildHour}`);
check("guild day counts all rows in the last 24h", countsA.guildDay === 4, `got ${countsA.guildDay}`);
const countsB = await shieldAttemptCounts(db, GUILD_A, hashB);
check("other applicant sees only their own hour count", countsB.applicantHour === 1 && countsB.guildHour === 4, `got ${JSON.stringify(countsB)}`);

// --- Route: /verify in shadow mode -----------------------------------------
const GUILD = "199999999999999999";
const ROLE = "800000000000000001";
const USER_NEAR = "100000000000000011";
const USER_CLEAN = "100000000000000012";
const USER_HAMMER = "100000000000000013";
const USER_NOAUDIT = "100000000000000014";
fakeDb.discordGuilds.set(GUILD, { roleId: ROLE, minScore: 50, allowSocial: false, basicRoleId: null });
fakeDb.seedPass("spiral_shield_near", { address: "0x0000000000000000000000000000000000000011", score: 0.52, isVerified: true });
fakeDb.seedPass("spiral_shield_clean", { address: "0x0000000000000000000000000000000000000012", score: 0.82, isVerified: true });
fakeDb.seedPass("spiral_shield_hammer", { address: "0x0000000000000000000000000000000000000013", score: 0.82, isVerified: true });
fakeDb.seedPass("spiral_shield_noaudit", { address: "0x0000000000000000000000000000000000000014", score: 0.82, isVerified: true });
fakeDb.discordLinks.set(USER_NEAR, { passId: "spiral_shield_near", createdAt: new Date() });
fakeDb.discordLinks.set(USER_CLEAN, { passId: "spiral_shield_clean", createdAt: new Date() });
fakeDb.discordLinks.set(USER_HAMMER, { passId: "spiral_shield_hammer", createdAt: new Date() });
fakeDb.discordLinks.set(USER_NOAUDIT, { passId: "spiral_shield_noaudit", createdAt: new Date() });
// D4 (audit 2026-12-26): the /verify wallet grant now requires the
// full Verified Human bar, so these fixtures hold the whole seal —
// linked wallet + fresh human check + wallet age 120 days — not just
// a passing score. (createdAt defaults to now, after the 2026-12-18
// bar, so the grant below comes from the bar itself, not
// grandfathering.)
const freshCheck = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000011", { identityId: "identity-shield-near", ageDays: 120, humanCheckExpiresAt: freshCheck });
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000012", { identityId: "identity-shield-clean", ageDays: 120, humanCheckExpiresAt: freshCheck });
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000013", { identityId: "identity-shield-hammer", ageDays: 120, humanCheckExpiresAt: freshCheck });
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000014", { identityId: "identity-shield-noaudit", ageDays: 120, humanCheckExpiresAt: freshCheck });

const rowsFor = (userId: string) =>
  fakeDb.shieldDecisions.filter((r) => r.applicantHash === shieldApplicantHash(GUILD, userId));

// 1. Near-threshold (52 vs bar 50): Shield reviews, V1 still grants.
discordCalls.length = 0;
const verifyNear = await postInteraction(command("verify", GUILD, USER_NEAR));
check(
  "/verify near-threshold still grants (V1 decides, Shield only observes)",
  replyContent(verifyNear).includes("✅ Verified human — score 52/100") &&
    discordCalls.some((c) => c.method === "PUT" && c.url.includes(`/members/${USER_NEAR}/roles/${ROLE}`)),
  replyContent(verifyNear),
);
const nearRows = rowsFor(USER_NEAR);
check("near-threshold /verify wrote one audit row", nearRows.length === 1, `got ${nearRows.length}`);
check(
  "near-threshold audit row is review / near-threshold",
  nearRows[0]?.decision === "review" && nearRows[0]?.reason === "near-threshold",
  nearRows[0] ? `${nearRows[0].decision}/${nearRows[0].reason}` : "no row",
);
check(
  "audit row stores the guild but no plaintext user id, wallet or pass id",
  nearRows[0]?.guildId === GUILD &&
    !JSON.stringify(nearRows[0]).includes(USER_NEAR) &&
    !JSON.stringify(nearRows[0]).includes("spiral_shield_near") &&
    !JSON.stringify(nearRows[0]).includes("0x"),
);
check(
  "audit row carries the rules version and the guild bar as the score",
  nearRows[0]?.rulesVersion === "shield-rules-v1" && nearRows[0]?.legacyScore === 52,
);

// 2. Clean applicant (82): Shield allows, V1 grants, allow row.
discordCalls.length = 0;
const verifyClean = await postInteraction(command("verify", GUILD, USER_CLEAN));
check(
  "/verify clean grants and audits allow",
  replyContent(verifyClean).includes("✅ Verified human — score 82/100") &&
    discordCalls.some((c) => c.method === "PUT" && c.url.includes(`/members/${USER_CLEAN}/roles/${ROLE}`)),
);
const cleanRows = rowsFor(USER_CLEAN);
check(
  "clean /verify wrote one allow row",
  cleanRows.length === 1 && cleanRows[0]?.decision === "allow" && cleanRows[0]?.reason === "all-checks-passed",
  cleanRows[0] ? `${cleanRows[0].decision}/${cleanRows[0].reason}` : "no row",
);

// 3. Hammering applicant: 6 prior evaluations in the last hour, so
//    Shield denies (velocity-exceeded) — but the grant STILL happens:
//    shadow mode never blocks on a Shield decision.
const hashHammer = shieldApplicantHash(GUILD, USER_HAMMER);
for (let i = 0; i < 6; i++) {
  await recordShieldDecision(db, evaluateShield(baseApplicant, { ...baseContext, guildId: GUILD }).audit, hashHammer);
}
const hammerCounts = await shieldAttemptCounts(db, GUILD, hashHammer);
check("hammering applicant counts 6 attempts in the last hour", hammerCounts.applicantHour === 6, `got ${hammerCounts.applicantHour}`);
discordCalls.length = 0;
const verifyHammer = await postInteraction(command("verify", GUILD, USER_HAMMER));
check(
  "/verify hammering applicant STILL grants (Shield deny does not block in shadow)",
  replyContent(verifyHammer).includes("✅ Verified human — score 82/100") &&
    discordCalls.some((c) => c.method === "PUT" && c.url.includes(`/members/${USER_HAMMER}/roles/${ROLE}`)),
  replyContent(verifyHammer),
);
const hammerRows = rowsFor(USER_HAMMER);
check(
  "hammering /verify audited as deny / velocity-exceeded",
  hammerRows.length === 7 && hammerRows[hammerRows.length - 1]?.decision === "deny" &&
    hammerRows[hammerRows.length - 1]?.reason === "velocity-exceeded",
  `${hammerRows.length} rows, last=${hammerRows[hammerRows.length - 1]?.decision}/${hammerRows[hammerRows.length - 1]?.reason}`,
);

// 4. Dead audit store: the INSERT fails, /verify still grants.
fakeDb.failNextMatching = "INSERT INTO v2_shield_decisions";
discordCalls.length = 0;
const verifyNoAudit = await postInteraction(command("verify", GUILD, USER_NOAUDIT));
check(
  "/verify with a failing audit store still grants",
  replyContent(verifyNoAudit).includes("✅ Verified human — score 82/100") &&
    discordCalls.some((c) => c.method === "PUT" && c.url.includes(`/members/${USER_NOAUDIT}/roles/${ROLE}`)),
  replyContent(verifyNoAudit),
);
check("failed audit insert wrote no row for that user", rowsFor(USER_NOAUDIT).length === 0);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
