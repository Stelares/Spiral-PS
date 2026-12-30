/**
 * Local tests for the Discord bot core — no Discord account, no
 * network, no secrets. Generates a throwaway Ed25519 keypair and
 * signs interaction payloads exactly the way Discord does.
 *
 * Run: bun scripts/test-discord.ts
 */
import { generateKeyPairSync, sign } from "node:crypto";
import {
  DISCORD_APPLICATION_ID,
  DISCORD_COMMANDS,
  DISCORD_PERMISSIONS,
  decideVerifiedHumanGrant,
  grantRole,
  hashLinkCode,
  meetsThreshold,
  newLinkCode,
  removeRole,
  verifiedHumanMissingSummary,
  verifyDiscordSignature,
} from "../lib/discord";
import { PLANS, freeGrantMonthKey, freeLimitMessage, planIsActive } from "../lib/plans";

// P2-11 (2026-12-28): lib/crypto.ts no longer falls back to a dev
// literal — the interaction handler encrypts guild settings, so the
// suite sets an explicit test secret (never a production value).
process.env.SESSION_SECRET ??= "test-only-discord-secret-not-production";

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

// Ed25519 signature verification, Discord-style.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const spki = publicKey.export({ format: "der", type: "spki" });
const publicKeyHex = spki.subarray(spki.length - 32).toString("hex");
const timestamp = String(Math.floor(Date.now() / 1000));
const body = JSON.stringify({ type: 1 });
const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");

check("valid signature accepted", verifyDiscordSignature(publicKeyHex, signature, timestamp, body));
check(
  "stale timestamp rejected (replay older than 5 minutes)",
  !verifyDiscordSignature(publicKeyHex, sign(null, Buffer.from("1765890000" + body), privateKey).toString("hex"), "1765890000", body),
);
check(
  "tampered body rejected",
  !verifyDiscordSignature(publicKeyHex, signature, timestamp, JSON.stringify({ type: 2 })),
);
check(
  "tampered timestamp rejected",
  !verifyDiscordSignature(publicKeyHex, signature, "1765890001", body),
);
check(
  "garbage signature rejected",
  !verifyDiscordSignature(publicKeyHex, "00".repeat(64), timestamp, body),
);
check("short public key rejected", !verifyDiscordSignature("abcd", signature, timestamp, body));
check("non-hex signature rejected", !verifyDiscordSignature(publicKeyHex, "zz", timestamp, body));

// Link codes: shape, uniqueness, hash-only storage.
const codes = new Set(Array.from({ length: 500 }, () => newLinkCode()));
check("link codes are 12 chars", [...codes].every((c) => c.length === 12));
check("link codes are unique", codes.size === 500);
check(
  "link code hash is sha256 hex, never the code",
  /^[0-9a-f]{64}$/.test(hashLinkCode("AbCdEfGh1234")) &&
    hashLinkCode("AbCdEfGh1234") !== "AbCdEfGh1234",
);
check("hash is deterministic", hashLinkCode("x") === hashLinkCode("x"));

// Threshold logic (score 0-1 vs guild bar 0-100).
check("50 meets 50", meetsThreshold(0.5, 50));
check("49 fails 50", !meetsThreshold(0.49, 50));
check("92 meets 50", meetsThreshold(0.92, 50));
check("0 meets 0", meetsThreshold(0, 0));
check("100 meets 100", meetsThreshold(1, 100));

// Commands & permissions: minimum privilege, admin commands gated.
check("five commands", DISCORD_COMMANDS.length === 5);
check(
  "commands are verify/check/unlink/setup/stats",
  DISCORD_COMMANDS.map((c) => c.name).join(",") === "verify,check,unlink,setup,stats",
);
check("permission is Manage Roles only", DISCORD_PERMISSIONS === 268435456);
check("permission is not Administrator", (DISCORD_PERMISSIONS & 0x8) === 0);
const setup = DISCORD_COMMANDS.find((c) => c.name === "setup");
check(
  "setup requires Manage Server by default",
  setup !== undefined && "default_member_permissions" in setup &&
    setup.default_member_permissions === "32",
);
check(
  "no DM commands",
  DISCORD_COMMANDS.every((c) => c.dm_permission === false),
);

// Plans: limits and gating (pure logic; DB assignment is manual).
check("free caps at 100/month", PLANS.free.monthlyLimit === 100);
check("free has no custom score", PLANS.free.customMinScore === false);
check("community is unlimited with custom score", PLANS.community.monthlyLimit === null && PLANS.community.customMinScore);
check("campaign is time-boxed", PLANS.campaign.timeBoxed === true);
check("platform is unlimited with custom score", PLANS.platform.monthlyLimit === null && PLANS.platform.customMinScore);
check("campaign without end date is inactive", !planIsActive("campaign", null));
check(
  "campaign with future end date is active",
  planIsActive("campaign", new Date(Date.now() + 86_400_000)),
);
check(
  "campaign with past end date is inactive",
  !planIsActive("campaign", new Date(Date.now() - 86_400_000)),
);
check("community without end date is active", planIsActive("community", null));
check(
  "free limit message names the cap and the upgrade",
  freeLimitMessage(100, 100).includes("100/100") && freeLimitMessage(100, 100).includes("Community"),
);

// Stage 6 — Discord REST retries, with fetch stubbed. grantRole /
// removeRole are the user-visible step of /verify: a transient 429
// or 5xx used to fail the whole verification. Retries honor
// Discord's Retry-After and never retry a 4xx (other than 429).
const realFetch = globalThis.fetch;
process.env.DISCORD_BOT_TOKEN = "test-bot-token";
let fetchCalls = 0;
function stubFetch(responses: (Response | Error)[]) {
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    const next = responses[Math.min(fetchCalls, responses.length - 1)];
    fetchCalls++;
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
}
const okRes = () => new Response(null, { status: 204 });
const errRes = (status: number, retryAfter?: number) =>
  new Response(
    retryAfter !== undefined ? JSON.stringify({ retry_after: retryAfter }) : null,
    { status, headers: retryAfter !== undefined ? { "Retry-After": String(retryAfter) } : {} },
  );

stubFetch([errRes(429, 0), okRes()]);
check("429 with Retry-After 0 retries and succeeds", (await grantRole("1", "2", "3")).ok === true);
check("429 retried exactly once", fetchCalls === 2);

stubFetch([errRes(500), errRes(502), okRes()]);
check("two 5xx then success", (await grantRole("1", "2", "3")).ok === true);
check("5xx retried twice", fetchCalls === 3);

stubFetch([errRes(429, 0), errRes(429, 0), errRes(429, 0)]);
const exhausted = await grantRole("1", "2", "3");
check("persistent 429 gives up after 3 attempts", exhausted.ok === false && exhausted.status === 429);
check("persistent 429 tried 3 times", fetchCalls === 3);

stubFetch([errRes(403)]);
const forbidden = await grantRole("1", "2", "3");
check("403 fails fast without retry", forbidden.ok === false && forbidden.status === 403);
check("403 tried once", fetchCalls === 1);

stubFetch([new Error("network down"), okRes()]);
check("network error retries and succeeds", (await removeRole("1", "2", "3")).ok === true);
check("network error retried once", fetchCalls === 2);

stubFetch([errRes(404)]);
check("404 fails fast", (await grantRole("1", "2", "3")).ok === false);
delete process.env.DISCORD_BOT_TOKEN;
globalThis.fetch = realFetch;
check("no bot token fails without a fetch", (await grantRole("1", "2", "3")).ok === false);

// ---------- P4: route-level interaction tests (simulated) ----------
// Real interactions route (app/api/discord/interactions/route.ts),
// signed exactly the way Discord signs, against the fake in-memory
// DB (scripts/test-fake-db.ts) and a stubbed Discord REST API. No
// Discord account, no network, no real guild. `next/server`'s
// after() throws outside a Next request scope, so it is shimmed
// here (mock.module) to run follow-ups on the next microtask.
import { mock } from "bun:test";
import { NextResponse } from "next/server";
mock.module("next/server", () => ({
  NextResponse,
  after: (cb: () => unknown) => {
    void Promise.resolve().then(() => cb());
  },
}));
import { installFakeDb } from "./test-fake-db";

const fakeDb = installFakeDb();
const { POST: interactionsPost } = await import("../app/api/discord/interactions/route");
const { createLinkCode, consumeLinkCode } = await import("../lib/discord");
const { getStoredSocialPassScore } = await import("../lib/discord");

const { publicKey: iPub, privateKey: iPriv } = generateKeyPairSync("ed25519");
const iSpki = iPub.export({ format: "der", type: "spki" });
const iPubHex = iSpki.subarray(iSpki.length - 32).toString("hex");
process.env.DISCORD_PUBLIC_KEY = iPubHex;
process.env.DISCORD_BOT_TOKEN = "test-bot-token";

function signInteraction(body: string, key = iPriv, ts = String(Math.floor(Date.now() / 1000))): { sig: string; ts: string } {
  return { sig: sign(null, Buffer.from(ts + body), key).toString("hex"), ts };
}

interface InteractionCall {
  method: string;
  url: string;
  body: string | null;
}
const discordCalls: InteractionCall[] = [];
let roleGrantBehavior: "ok" | "fail-500" | "slow" = "ok";
let memberFixture: { joined_at: string; roles: string[]; premium_since: string | null } = {
  joined_at: "2021-01-15T00:00:00.000Z",
  roles: ["900000000000000001", "900000000000000002", "900000000000000003", "900000000000000004", "900000000000000005"],
  premium_since: null,
};
const rolesFixture: { id: string; managed: boolean }[] = [
  { id: "900000000000000001", managed: false },
  { id: "900000000000000002", managed: false },
  { id: "900000000000000003", managed: false },
  { id: "900000000000000004", managed: false },
  { id: "900000000000000005", managed: false },
  { id: "800000000000000001", managed: true },
];
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? init.body : null;
  discordCalls.push({ method, url, body });
  if (url.includes("/members/") && url.includes("/roles/")) {
    if (roleGrantBehavior === "fail-500") return new Response(null, { status: 500 });
    if (roleGrantBehavior === "slow") await new Promise((r) => setTimeout(r, 2600));
    return new Response(null, { status: 204 });
  }
  if (url.includes("/members/")) {
    return new Response(JSON.stringify(memberFixture), { status: 200 });
  }
  if (url.includes("/guilds/") && url.endsWith("/roles")) {
    return new Response(JSON.stringify(rolesFixture), { status: 200 });
  }
  if (url.includes("/applications/") && url.endsWith("/commands")) {
    return new Response("{}", { status: 200 });
  }
  if (url.includes("/webhooks/")) {
    return new Response("{}", { status: 200 });
  }
  return new Response(null, { status: 404 });
}) as typeof fetch;

const GUILD1 = "1582737720625860640";
const GUILD2 = "777777777777777777";
const ROLE1 = "800000000000000001";
const ROLE2 = "800000000000000002";
const ROLE_BASIC = "800000000000000003";
const USER_IDENTITY = "100000000000000006";
const IDENTITY_BASIC = "identity-test-basic-001";
const USER_HIGH = "100000000000000001";
const USER_LOW = "100000000000000002";
const USER_MID = "100000000000000003";
/** Score 80, wallet 1 day old, no human check: the audit D4 case —
 *  score alone would grant, the full bar must refuse. */
const USER_NOCHECK = "100000000000000007";
const USER_UNLINKED = "100000000000000004";
const USER_ADMIN = "100000000000000005";
/** Snowflake for an account created 2020-06-01 (old enough to seal). */
const snowflakeFor = (ms: number) =>
  ((BigInt(ms - 1420070400000) << BigInt(22)) | BigInt(1)).toString();
const USER_SOCIAL_OLD = snowflakeFor(Date.UTC(2020, 5, 1));
const USER_SOCIAL_YOUNG = snowflakeFor(Date.UTC(2026, 10, 1));

fakeDb.seedPass("spiral_test_high", { address: "0x0000000000000000000000000000000000000001", score: 0.8, isVerified: true, createdAt: new Date("2026-12-20T00:00:00.000Z") });
fakeDb.seedPass("spiral_test_low", { address: "0x0000000000000000000000000000000000000002", score: 0.3, isVerified: false });
fakeDb.seedPass("spiral_test_mid", { address: "0x0000000000000000000000000000000000000003", score: 0.6, isVerified: true, createdAt: new Date("2026-12-20T00:00:00.000Z") });
fakeDb.seedPass("spiral_test_nocheck", { address: "0x0000000000000000000000000000000000000004", score: 0.8, isVerified: true, createdAt: new Date("2026-12-20T00:00:00.000Z") });
fakeDb.discordLinks.set(USER_HIGH, { passId: "spiral_test_high", createdAt: new Date() });
fakeDb.discordLinks.set(USER_LOW, { passId: "spiral_test_low", createdAt: new Date() });
fakeDb.discordLinks.set(USER_MID, { passId: "spiral_test_mid", createdAt: new Date() });
fakeDb.discordLinks.set(USER_NOCHECK, { passId: "spiral_test_nocheck", createdAt: new Date() });
// D4 (audit 2026-12-26): the wallet /verify grant now requires the
// full Verified Human bar, so HIGH and MID hold the whole seal —
// linked wallet + fresh human check + wallet age 120 days. Their
// createdAt is after the 2026-12-18 bar, so the grant comes from
// the bar itself, not grandfathering. NOCHECK is the audit's case:
// a 1-day-old wallet with score 80 and no human check — linked,
// but holding no seal.
const freshCheck = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000001", { identityId: "identity-test-high-001", ageDays: 120, humanCheckExpiresAt: freshCheck });
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000003", { identityId: "identity-test-mid-001", ageDays: 120, humanCheckExpiresAt: freshCheck });
fakeDb.seedWalletVerification("0x0000000000000000000000000000000000000004", { identityId: "identity-test-nocheck-001", ageDays: 1 });

// --- decideVerifiedHumanGrant: the full seal bar, not score alone ---
const vhConfig = { roleId: ROLE1, minScore: 50 };
check(
  "Verified Human grant: sealed member at 80 meets the bar",
  decideVerifiedHumanGrant({ verifiedHuman: true, revoked: false }, vhConfig, 80).allowed === true,
);
check(
  "Verified Human grant: score-only member (no seal) gets no role",
  decideVerifiedHumanGrant({ verifiedHuman: false, revoked: false }, vhConfig, 80).reason ===
    "verified-human-not-earned",
);
check(
  "Verified Human grant: revoked member gets no role even with the seal",
  decideVerifiedHumanGrant({ verifiedHuman: true, revoked: true }, vhConfig, 80).reason ===
    "verification-revoked",
);
check(
  "Verified Human grant: sealed member below a custom 70 bar gets no role",
  decideVerifiedHumanGrant({ verifiedHuman: true, revoked: false }, { roleId: ROLE1, minScore: 70 }, 60)
    .reason === "below-guild-min-score",
);
check(
  "Verified Human grant: no guild config grants nothing",
  decideVerifiedHumanGrant({ verifiedHuman: true, revoked: false }, null, 80).reason ===
    "guild-not-configured",
);
check(
  "missing-legs summary names the human check and wallet age",
  verifiedHumanMissingSummary(["human-check", "wallet-age"]) ===
    "a fresh human check and a wallet active 90+ days",
);
fakeDb.guildPlans.set(GUILD2, { plan: "community", endsAt: null });

async function postInteraction(
  payload: Record<string, unknown>,
  opts: { sign?: boolean; key?: typeof iPriv; timestamp?: string } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.sign !== false) {
    const { sig, ts } = signInteraction(body, opts.key ?? iPriv, opts.timestamp);
    headers["x-signature-ed25519"] = sig;
    headers["x-signature-timestamp"] = ts;
  }
  const res = await interactionsPost(
    new Request("https://www.spiralid.com/api/discord/interactions", {
      method: "POST",
      headers,
      body,
    }),
  );
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function command(
  name: string,
  guildId: string | undefined,
  userId: string,
  permissions = "0",
  options?: { name: string; value: string | number | boolean }[],
): Record<string, unknown> {
  return {
    type: 2,
    id: "1000000000000000001",
    application_id: DISCORD_APPLICATION_ID,
    token: "test-interaction-token",
    guild_id: guildId,
    member: guildId ? { user: { id: userId }, permissions } : undefined,
    user: guildId ? undefined : { id: userId },
    data: { name, options },
  };
}

const replyContent = (r: { json: Record<string, unknown> }): string => {
  const data = r.json.data as { content?: string } | undefined;
  return data?.content ?? "";
};

// --- signature gate ---
const pingBody = JSON.stringify({ type: 1, id: "1", application_id: DISCORD_APPLICATION_ID, token: "t" });
const pingUnsigned = await interactionsPost(
  new Request("https://www.spiralid.com/api/discord/interactions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: pingBody,
  }),
);
check("unsigned interaction rejected 401", pingUnsigned.status === 401);
const { sig: forgedSig, ts: forgedTs } = signInteraction(pingBody, generateKeyPairSync("ed25519").privateKey);
const pingForged = await interactionsPost(
  new Request("https://www.spiralid.com/api/discord/interactions", {
    method: "POST",
    headers: { "x-signature-ed25519": forgedSig, "x-signature-timestamp": forgedTs, "content-type": "application/json" },
    body: pingBody,
  }),
);
check("interaction signed with another key rejected 401", pingForged.status === 401);
const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
const { sig: staleSig } = signInteraction(pingBody, iPriv, oldTs);
const pingStale = await interactionsPost(
  new Request("https://www.spiralid.com/api/discord/interactions", {
    method: "POST",
    headers: { "x-signature-ed25519": staleSig, "x-signature-timestamp": oldTs, "content-type": "application/json" },
    body: pingBody,
  }),
);
check("replayed interaction (stale timestamp) rejected 401", pingStale.status === 401);

// --- PING ---
const { sig: pingSig, ts: pingTs } = signInteraction(pingBody);
const pingOk = await interactionsPost(
  new Request("https://www.spiralid.com/api/discord/interactions", {
    method: "POST",
    headers: { "x-signature-ed25519": pingSig, "x-signature-timestamp": pingTs, "content-type": "application/json" },
    body: pingBody,
  }),
);
const pingJson = (await pingOk.json()) as { type?: number };
check("valid PING answered type 1", pingOk.status === 200 && pingJson.type === 1);

// --- /setup ---
const setupNonAdmin = await postInteraction(command("setup", GUILD1, USER_UNLINKED, "0", [{ name: "role", value: ROLE1 }]));
check("/setup by non-admin refused", replyContent(setupNonAdmin).includes("Only members with **Manage Server**"));
check("/setup by non-admin saves nothing", !fakeDb.discordGuilds.has(GUILD1));
const setupAdmin = await postInteraction(
  command("setup", GUILD1, USER_ADMIN, "32", [{ name: "role", value: ROLE1 }]),
);
check("/setup by admin saves the role at min 50", fakeDb.discordGuilds.get(GUILD1)?.roleId === ROLE1 && fakeDb.discordGuilds.get(GUILD1)?.minScore === 50);
check("/setup reply tells members to run /verify", replyContent(setupAdmin).includes("/verify"));
const setupCustomFree = await postInteraction(
  command("setup", GUILD1, USER_ADMIN, "32", [
    { name: "role", value: ROLE1 },
    { name: "min_score", value: 70 },
  ]),
);
check(
  "custom min score on Free stays at 50 with the upgrade note",
  fakeDb.discordGuilds.get(GUILD1)?.minScore === 50 && replyContent(setupCustomFree).includes("Community plan"),
);
const setupSocial = await postInteraction(
  command("setup", GUILD1, USER_ADMIN, "32", [
    { name: "role", value: ROLE1 },
    { name: "social", value: true },
  ]),
);
check("/setup social:true enables no-wallet verification", fakeDb.discordGuilds.get(GUILD1)?.allowSocial === true);
check("/setup social reply names the Community Verified seal", replyContent(setupSocial).includes("Community Verified"));
const setupCommunity = await postInteraction(
  command("setup", GUILD2, USER_ADMIN, "32", [
    { name: "role", value: ROLE2 },
    { name: "min_score", value: 70 },
  ]),
);
check(
  "custom min score on Community is kept",
  fakeDb.discordGuilds.get(GUILD2)?.minScore === 70 &&
    replyContent(setupCommunity).includes("**70+**"),
);
const setupBasic = await postInteraction(
  command("setup", GUILD1, USER_ADMIN, "32", [
    { name: "role", value: ROLE1 },
    { name: "basic_role", value: ROLE_BASIC },
  ]),
);
check(
  "/setup basic_role saves a distinct basic role",
  fakeDb.discordGuilds.get(GUILD1)?.basicRoleId === ROLE_BASIC,
);
check("/setup basic_role reply names the Basic Verified role", replyContent(setupBasic).includes("Basic Verified"));
const setupBasicSame = await postInteraction(
  command("setup", GUILD1, USER_ADMIN, "32", [
    { name: "role", value: ROLE1 },
    { name: "basic_role", value: ROLE1 },
  ]),
);
check(
  "/setup basic_role equal to the seal role is refused and keeps the old basic role",
  replyContent(setupBasicSame).includes("must be a different role") &&
    fakeDb.discordGuilds.get(GUILD1)?.basicRoleId === ROLE_BASIC,
);

// --- /stats ---
const statsNonAdmin = await postInteraction(command("stats", GUILD1, USER_UNLINKED, "0"));
check("/stats by non-admin refused", replyContent(statsNonAdmin).includes("Only members with **Manage Server**"));
const statsAdmin = await postInteraction(command("stats", GUILD1, USER_ADMIN, "32"));
check(
  "/stats shows Free plan + usage + role + social state",
  replyContent(statsAdmin).includes("Plan **Free**") &&
    replyContent(statsAdmin).includes("0/100 verified this month") &&
    replyContent(statsAdmin).includes("No-wallet verification: on"),
);
const statsNoSetup = await postInteraction(command("stats", "666666666666666666", USER_ADMIN, "32"));
check("/stats without setup tells the admin to run /setup", replyContent(statsNoSetup).includes("Run `/setup` first"));

// --- /verify: wallet path ---
const verifyNoSetup = await postInteraction(command("verify", "666666666666666666", USER_HIGH, "0"));
check("/verify without setup tells the member to ask an admin", replyContent(verifyNoSetup).includes("isn't set up in this server yet"));
discordCalls.length = 0;
const verifyHigh = await postInteraction(command("verify", GUILD1, USER_HIGH, "0"));
check(
  "/verify with fresh score 80 grants and says Verified human",
  replyContent(verifyHigh).includes("✅ Verified human — score 80/100") &&
    discordCalls.some((c) => c.method === "PUT" && c.url.includes(`/members/${USER_HIGH}/roles/${ROLE1}`)),
);
check("grant recorded in the DB", fakeDb.discordGrants.has(`${GUILD1}:${USER_HIGH}`));
check(
  "Free-cap slot reserved before the grant",
  fakeDb.freeReservations.has(`${GUILD1}:${USER_HIGH}:${freeGrantMonthKey()}`),
);
discordCalls.length = 0;
const verifyLow = await postInteraction(command("verify", GUILD1, USER_LOW, "0"));
check(
  "/verify below the bar refuses without a role call",
  replyContent(verifyLow).includes("score is 30/100 and this server asks for 50") &&
    !discordCalls.some((c) => c.url.includes("/roles/")),
);
const verifyMidBelowCustom = await postInteraction(command("verify", GUILD2, USER_MID, "0"));
check("/verify below a custom 70 bar refuses", replyContent(verifyMidBelowCustom).includes("score is 60/100 and this server asks for 70"));
const verifyHighCustom = await postInteraction(command("verify", GUILD2, USER_HIGH, "0"));
check("/verify above a custom 70 bar grants", replyContent(verifyHighCustom).includes("✅ Verified human — score 80/100"));

// D4: the audit's case — score 80, 1-day-old wallet, no human check.
// Score alone would have granted; the full bar must refuse, with no
// Discord role call at all.
discordCalls.length = 0;
const verifyNoCheck = await postInteraction(command("verify", GUILD1, USER_NOCHECK, "0"));
check(
  "/verify with score 80 but no human check refuses the role",
  replyContent(verifyNoCheck).includes("also needs a fresh human check") &&
    !discordCalls.some((c) => c.url.includes("/roles/")),
);

// --- /verify: role grant failure is a retryable, readable error ---
roleGrantBehavior = "fail-500";
discordCalls.length = 0;
const verifyGrantFail = await postInteraction(command("verify", GUILD1, USER_MID, "0"));
check(
  "/verify when Discord 500s three times says the role could not be granted",
  replyContent(verifyGrantFail).includes("couldn't grant the role") && replyContent(verifyGrantFail).includes("score 60/100"),
);
check(
  "failed grant retried 3 times before giving up",
  discordCalls.filter((c) => c.method === "PUT" && c.url.includes("/roles/")).length === 3,
);
roleGrantBehavior = "ok";

// --- /verify: unlinked member gets a single-use link code ---
discordCalls.length = 0;
const verifyUnlinked = await postInteraction(command("verify", GUILD1, USER_UNLINKED, "0"));
const unlinkedComponents = (verifyUnlinked.json.data as { components?: { components?: { url?: string }[] }[] } | undefined)?.components;
const linkUrl = unlinkedComponents?.[0]?.components?.[0]?.url ?? "";
check(
  "/verify unlinked issues a link-code button",
  replyContent(verifyUnlinked).includes("expires in 15 minutes") && linkUrl.includes("/discord/link?code="),
);
const linkCode = linkUrl.split("code=")[1] ?? "";
const consumedOnce = await consumeLinkCode(linkCode);
check("link code consumes once", consumedOnce.ok === true && consumedOnce.discordUserId === USER_UNLINKED);
const consumedTwice = await consumeLinkCode(linkCode);
check("replayed link code rejected as used", consumedTwice.ok === false && consumedTwice.reason === "used");
const createdCode = await createLinkCode(USER_UNLINKED, GUILD1);
check("fresh link code is 12 chars", createdCode.length === 12);
check("fresh link code consumes once", (await consumeLinkCode(createdCode)).ok === true);
check("consuming an unknown code is invalid", (await consumeLinkCode("ZZZZZZZZZZZZ")).ok === false);

// --- /verify: wallet-free identity link, fail-closed -------------------
// The identity is linked, but the fake has no verification rows, so
// the fresh state reads as "no human check" — /verify must NOT grant
// and must fall through to a fresh link code (the member re-does the
// human check on the website), never fail the whole command.
fakeDb.identityLinks.set(USER_IDENTITY, { identityId: IDENTITY_BASIC, createdAt: new Date() });
const verifyIdentity = await postInteraction(command("verify", GUILD1, USER_IDENTITY, "0"));
check(
  "/verify identity link without a fresh human check falls through to a fresh link",
  replyContent(verifyIdentity).includes("expires in 15 minutes"),
);
check(
  "/verify identity link without a fresh check grants nothing",
  !discordCalls.some((c) => c.method === "PUT" && c.url.includes("/roles/")),
);

// --- /check ---
const checkHigh = await postInteraction(command("check", GUILD1, USER_HIGH, "0"));
check(
  "/check shows score, seal and threshold",
  replyContent(checkHigh).includes("score **80/100**") &&
    replyContent(checkHigh).includes("Verified Human seal active") &&
    replyContent(checkHigh).includes("meets this server's 50-point bar"),
);
const checkUnlinked = await postInteraction(command("check", GUILD1, USER_UNLINKED, "0"));
check("/check unlinked says no pass is linked", replyContent(checkUnlinked).includes("No Spiral Pass linked"));

// --- /verify: social path (no wallet) ---
fakeDb.seedSocialPass({
  id: "spiral_social_test_old",
  provider: "discord",
  providerUserId: USER_SOCIAL_OLD,
  score: 0.28,
  sealed: true,
  signals: null,
  isPublic: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  lastCompleteAt: new Date(),
});
fakeDb.socialLinks.set(USER_SOCIAL_OLD, { socialPassId: "spiral_social_test_old" });
discordCalls.length = 0;
const verifySocial = await postInteraction(command("verify", GUILD1, USER_SOCIAL_OLD, "0"));
check(
  "/verify social sealed grants with Community Verified (28/40)",
  replyContent(verifySocial).includes("✅ Community Verified — score 28/40") &&
    discordCalls.some((c) => c.method === "PUT" && c.url.includes(`/members/${USER_SOCIAL_OLD}/roles/${ROLE1}`)),
);
check(
  "social reply says it is NOT the Verified Human seal",
  replyContent(verifySocial).includes("not the Verified Human seal"),
);
const storedSocial = await getStoredSocialPassScore("spiral_social_test_old");
check("social pass never carries isVerified=true", storedSocial?.isVerified === false && storedSocial?.sealed === true);
// Social off: same member in GUILD2 (allowSocial false) gets the disabled reply.
const verifySocialOff = await postInteraction(command("verify", GUILD2, USER_SOCIAL_OLD, "0"));
check(
  "/verify social when the guild disabled it refuses",
  replyContent(verifySocialOff).includes("hasn't enabled verification without a wallet"),
);
// Young account: floors not met, seal lost, role removed.
fakeDb.seedSocialPass({
  id: "spiral_social_test_young",
  provider: "discord",
  providerUserId: USER_SOCIAL_YOUNG,
  score: 0.1,
  sealed: false,
  signals: null,
  isPublic: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  lastCompleteAt: new Date(),
});
fakeDb.socialLinks.set(USER_SOCIAL_YOUNG, { socialPassId: "spiral_social_test_young" });
memberFixture = {
  joined_at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
  roles: ["900000000000000001"],
  premium_since: null,
};
discordCalls.length = 0;
const verifySocialYoung = await postInteraction(command("verify", GUILD1, USER_SOCIAL_YOUNG, "0"));
check(
  "/verify social below the seal removes the role and says so",
  replyContent(verifySocialYoung).includes("the seal is no longer active and the role was removed") &&
    discordCalls.some((c) => c.method === "DELETE" && c.url.includes(`/members/${USER_SOCIAL_YOUNG}/roles/${ROLE1}`)),
);

// --- /unlink ---
discordCalls.length = 0;
const unlinkHigh = await postInteraction(command("unlink", GUILD1, USER_HIGH, "0"));
check(
  "/unlink removes the role and the link",
  replyContent(unlinkHigh).includes("Unlinked.") &&
    discordCalls.some((c) => c.method === "DELETE" && c.url.includes(`/members/${USER_HIGH}/roles/${ROLE1}`)) &&
    !fakeDb.discordLinks.has(USER_HIGH),
);
const unlinkNone = await postInteraction(command("unlink", GUILD1, USER_UNLINKED, "0"));
check("/unlink with nothing linked says so", replyContent(unlinkNone).includes("No Spiral Pass is linked"));

// --- unknown command + DM ---
const unknown = await postInteraction(command("dance", GUILD1, USER_HIGH, "0"));
check("unknown command gets a pointer to /verify", replyContent(unknown).includes("Try `/verify`"));
const dm = await postInteraction(command("verify", undefined, USER_HIGH, "0"));
check("commands in DMs are refused", replyContent(dm).includes("work inside a server, not in DMs"));

// --- deferred reply (slow handler -> type 5 + follow-up edit) ---
roleGrantBehavior = "slow";
discordCalls.length = 0;
const deferred = await postInteraction(command("verify", GUILD1, USER_MID, "0"));
check("slow /verify defers with type 5", deferred.json.type === 5);
let followup: InteractionCall | undefined;
for (let i = 0; i < 60 && !followup; i++) {
  await new Promise((r) => setTimeout(r, 100));
  followup = discordCalls.find((c) => c.method === "PATCH" && c.url.includes("/webhooks/"));
}
check(
  "deferred /verify edits the original reply with the result",
  followup !== undefined && (followup?.body ?? "").includes("Verified human — score 60/100"),
);
roleGrantBehavior = "ok";

globalThis.fetch = realFetch;
delete process.env.DISCORD_PUBLIC_KEY;
delete process.env.DISCORD_BOT_TOKEN;

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
