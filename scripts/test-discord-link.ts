/**
 * Discord link page and unlink tests: which options the page opens
 * with, what it shows before linking, and that unlinking leaves no
 * Spiral ID role behind.
 *
 * Drives the real link and interactions routes with a stubbed Discord.
 * Default: in-memory database, no network (this is what CI runs). The
 * same checks also run against a real local Postgres, wiped first:
 *
 *   DISCORD_TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/discord_test \
 *     bun scripts/test-discord-link.ts
 *
 * Only a localhost database whose name ends in "_test" is accepted.
 */
import { mock } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { NextResponse } from "next/server";
import { installFakeDb, type FakePool } from "./test-fake-db";

for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
]) {
  delete process.env[name];
}
process.env.SESSION_SECRET = "test_session_secret_only";
process.env.DISCORD_BOT_TOKEN = "test_bot_token_only_never_real";
process.env.DISCORD_CLIENT_ID = "123456789012345678";
process.env.VERCEL = "1";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
process.env.DISCORD_PUBLIC_KEY = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");

const realDbUrl = process.env.DISCORD_TEST_DATABASE_URL;
let fake: FakePool | null = null;
if (realDbUrl) {
  const parsed = new URL(realDbUrl);
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || !parsed.pathname.endsWith("_test")) {
    throw new Error("DISCORD_TEST_DATABASE_URL must be a localhost database named *_test");
  }
  process.env.DATABASE_URL = realDbUrl;
} else {
  fake = installFakeDb();
}

mock.module("next/server", () => ({
  NextResponse,
  after: (cb: () => unknown) => {
    void Promise.resolve().then(() => cb());
  },
}));

const { ensureSchema, getDb } = await import("../lib/db");
const db = getDb();
if (!db) throw new Error("no test database");
if (realDbUrl) await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await ensureSchema(db);

let session: { address: string | null; identityId?: string; createdAt: number } | null = null;
const realSession = await import("../lib/session");
mock.module("../lib/session", () => ({ ...realSession, getSession: async () => session }));

const { GET: sessionGet } = await import("../app/api/auth/session/route");
const linkRoute = await import("../app/api/discord/link/route");
const { POST: interactionsPost } = await import("../app/api/discord/interactions/route");
const { linkEntryForSession } = await import("../lib/discord-link-view");
const discord = await import("../lib/discord");

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, extra: unknown = "") {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}`, extra);
  }
}

// --- stubbed Discord ----------------------------------------------------
const roles = new Set<string>();
const refuse = new Set<string>();
let namesUp = true;
let onGrant: (() => Promise<unknown>) | null = null;
globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  const path = new URL(String(input)).pathname.replace(/^\/api\/v\d+/, "");
  if (!String(input).startsWith("https://discord.com/")) throw new Error(`unexpected network call: ${String(input)}`);
  const role = /^\/guilds\/(\d+)\/members\/(\d+)\/roles\/(\d+)$/.exec(path);
  if (role) {
    const key = `${role[1]}:${role[2]}:${role[3]}`;
    if (refuse.has(role[1])) return Response.json({ code: 50013 }, { status: 403 });
    if (init?.method === "PUT") {
      roles.add(key);
      await onGrant?.();
    } else if (!roles.delete(key)) {
      return Response.json({ code: 10011 }, { status: 404 });
    }
    return new Response(null, { status: 204 });
  }
  if (!namesUp) return new Response(null, { status: 500 });
  const user = /^\/users\/(\d+)$/.exec(path);
  if (user) return Response.json({ id: user[1], username: `user${user[1].slice(-3)}`, global_name: "Some Name" });
  const guild = /^\/guilds\/(\d+)$/.exec(path);
  if (guild) return Response.json({ id: guild[1], name: "Test Server" });
  return new Response(null, { status: 404 });
}) as typeof fetch;

// --- helpers --------------------------------------------------------------
let seq = 0;
const newId = () => String(BigInt("500000000000000000") + BigInt(++seq));
const nextIp = () => `10.2.${Math.floor(++seq / 250)}.${(seq % 250) + 1}`;

/** A pass that holds the seal: verified before the full bar existed. */
async function newPass(): Promise<{ passId: string; address: string }> {
  const address = `0x${(++seq).toString(16).padStart(40, "0")}`;
  const passId = `spiral_link_test_${seq}`;
  const createdAt = new Date("2026-01-01T00:00:00.000Z");
  if (fake) {
    fake.seedPass(passId, { address, score: 0.8, isVerified: true, updatedAt: new Date(), createdAt });
  } else {
    await db!.query(
      "INSERT INTO v2_users (address, score, is_verified, created_at, updated_at) VALUES ($1, 0.8, true, $2, now())",
      [address, createdAt],
    );
    await db!.query("INSERT INTO v2_passes (id, address) VALUES ($1, $2)", [passId, address]);
  }
  return { passId, address };
}
const signIn = (address: string) => { session = { address, createdAt: Date.now() }; };

async function run(name: string, guildId: string, userId: string): Promise<string> {
  const body = JSON.stringify({
    type: 2,
    id: "1000000000000000001",
    application_id: process.env.DISCORD_CLIENT_ID,
    token: "test-interaction-token",
    guild_id: guildId,
    member: { user: { id: userId }, permissions: "0" },
    data: { name },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await interactionsPost(
    new Request("https://app.test/api/discord/interactions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": sign(null, Buffer.from(ts + body), privateKey).toString("hex"),
        "x-signature-timestamp": ts,
      },
      body,
    }),
  );
  return ((await res.json()) as { data?: { content?: string } }).data?.content ?? "";
}

async function call(method: "GET" | "POST" | "DELETE", code?: string, body?: Record<string, unknown>) {
  const handler = (linkRoute as Record<string, unknown>)[method] as ((r: Request) => Promise<Response>) | undefined;
  if (!handler) return { status: 405, data: null, code: "" };
  const res = await handler(
    new Request(`https://app.test/api/discord/link${code && method === "GET" ? `?code=${code}` : ""}`, {
      method,
      headers: {
        "content-type": "application/json",
        origin: "https://app.test",
        host: "app.test",
        "x-real-ip": nextIp(),
        "x-forwarded-for": nextIp(),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code?: string } };
  return { status: res.status, data: json.data ?? null, code: json.error?.code ?? "" };
}
const link = (code: string) => call("POST", undefined, { code, method: "wallet" });
const rolesOf = (userId: string) => [...roles].filter((key) => key.split(":")[1] === userId);

async function newServer(basic = false) {
  const guildId = newId();
  const roleId = newId();
  const basicRoleId = basic ? newId() : null;
  await discord.setGuildConfig(guildId, roleId, 50, false, basicRoleId);
  return { guildId, roleId, basicRoleId };
}
async function linkedMember(guildId: string) {
  const { passId, address } = await newPass();
  const userId = newId();
  await discord.createLink(userId, passId);
  const reply = await run("verify", guildId, userId);
  if (!reply.includes("✅") || rolesOf(userId).length !== 1) throw new Error(`setup: no role granted: ${reply}`);
  return { userId, passId, address };
}

// --- which options the page opens with ------------------------------------
{
  session = null;
  const res = await sessionGet(new Request("https://app.test/api/auth/session"));
  check(
    "a visitor without a login gets every option, from the real session answer",
    res.status === 200 && linkEntryForSession(res.ok, await res.json()) === "signed-out",
  );
  check("a failed session read gets every option", linkEntryForSession(false, null) === "signed-out");
  check(
    "a Google or passkey login gets the Basic Verified path",
    linkEntryForSession(true, { success: true, data: { session: { identityId: "i", maskedWallet: null } } }) === "basic",
  );
  check(
    "a wallet login gets the wallet confirmation",
    linkEntryForSession(true, { data: { session: { identityId: "i", maskedWallet: "0x12…34" } } }) === "wallet",
  );
}

// --- what the page shows before linking -----------------------------------
{
  const { guildId } = await newServer();
  const userId = newId();
  const code = await discord.createLinkCode(userId, guildId);
  session = null;
  const info = await call("GET", code);
  const request = info.data?.request as { account?: { username?: string }; guildName?: string } | null;
  check(
    "the page names the Discord account and server of the link",
    request?.account?.username === `user${userId.slice(-3)}` && request?.guildName === "Test Server",
    info,
  );
  check("no raw Discord id is returned", !JSON.stringify(info.data).includes(userId) && !JSON.stringify(info.data).includes(guildId));
  check("reading it does not use up the link", (await discord.peekLinkCode(code)).ok);
  namesUp = false;
  const down = await call("GET", code);
  check("Discord not answering is not an error", down.status === 200 && (down.data?.request as { account: unknown }).account === null, down);
  namesUp = true;
  check("an unknown link names nobody", (await call("GET", "NOSUCHCODE")).data?.request === null);
}

// --- a pass linked to another Discord account -------------------------------
{
  const { guildId } = await newServer();
  const other = await linkedMember(guildId);
  const mine = newId();
  const code = await discord.createLinkCode(mine, guildId);
  signIn(other.address);
  const blocked = await link(code);
  check("a pass linked elsewhere is refused", blocked.status === 409 && blocked.code === "LINKED_ELSEWHERE", blocked);
  check("the refusal does not use up the link", (await discord.peekLinkCode(code)).ok);
  const info = await call("GET", code);
  check(
    "the page names the account the pass is linked to",
    (info.data?.otherLink as { account?: { username?: string } } | null)?.account?.username === `user${other.userId.slice(-3)}`,
    info,
  );
  session = null;
  check("unlinking on the website needs a login", (await call("DELETE")).status === 401);
  signIn((await newPass()).address);
  check("a login with no linked Discord has nothing to unlink", (await call("DELETE")).status === 404);
  check("another login does not touch the link", (await discord.getLinkByDiscordUser(other.userId)) !== null);
  signIn(other.address);
  const unlinked = await call("DELETE");
  check("the pass owner can unlink on the website", unlinked.status === 200 && (await discord.getLinkByDiscordUser(other.userId)) === null, unlinked);
  check("the role goes with it", rolesOf(other.userId).length === 0);
  const linked = await link(code);
  check("the same link then works", linked.status === 200 && linked.data?.roleGranted === true && rolesOf(mine).length === 1, linked);
  check("a link works once", (await link(code)).code === "LINK_CODE_INVALID");
  session = null;
}

// --- /unlink ----------------------------------------------------------------
{
  const a = await newServer();
  const b = await newServer();
  const { userId } = await linkedMember(a.guildId);
  await run("verify", b.guildId, userId);
  const reply = await run("unlink", a.guildId, userId);
  check("/unlink removes the role in every server", rolesOf(userId).length === 0 && reply.startsWith("Unlinked."), reply);
}
{
  const { guildId } = await newServer();
  const { userId } = await linkedMember(guildId);
  await discord.setGuildConfig(guildId, newId(), 50, false, null);
  await run("unlink", guildId, userId);
  check("/unlink removes the role granted before /setup changed it", rolesOf(userId).length === 0, rolesOf(userId));
}
{
  const { guildId } = await newServer();
  const { userId } = await linkedMember(guildId);
  refuse.add(guildId);
  const reply = await run("unlink", guildId, userId);
  check("/unlink says so when Discord refuses the removal", reply.includes("couldn't remove the Spiral ID role in 1 server"), reply);
  check("the account is unlinked anyway", (await discord.getLinkByDiscordUser(userId)) === null);
  refuse.delete(guildId);
  const again = await run("unlink", guildId, userId);
  check("running /unlink again removes the role left behind", rolesOf(userId).length === 0 && again.startsWith("Unlinked."), again);
  check("then there is nothing left to unlink", (await run("unlink", guildId, userId)).includes("No Spiral Pass is linked"));
}
{
  const { guildId, roleId } = await newServer();
  const { passId } = await newPass();
  const userId = newId();
  await discord.createLink(userId, passId);
  roles.add(`${guildId}:${userId}:${roleId}`);
  await run("unlink", guildId, userId);
  check("/unlink removes a role that was never recorded, in the server it runs in", rolesOf(userId).length === 0);
}
{
  const { guildId } = await newServer();
  const { passId } = await newPass();
  const userId = newId();
  await discord.createLink(userId, passId);
  onGrant = () => {
    onGrant = null;
    return run("unlink", guildId, userId);
  };
  const reply = await run("verify", guildId, userId);
  check("an /unlink during /verify leaves no role", rolesOf(userId).length === 0, rolesOf(userId));
  check("and /verify does not claim the role was granted", !reply.includes("✅"), reply);
}

console.log(`\n${passed} passed, ${failed} failed (${realDbUrl ? "local Postgres" : "in-memory database"})`);
process.exit(failed > 0 ? 1 : 0);
