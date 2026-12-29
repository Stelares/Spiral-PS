/**
 * Discord role expiry tests: off by default, report mode changes
 * nothing, and enforce mode removes a role only after its verification
 * has stayed expired for the whole grace period.
 *
 * Default: in-memory database, stubbed Discord, no network (this is
 * what CI runs). The same checks also run against a real local
 * Postgres, wiped first:
 *
 *   DISCORD_TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/discord_test \
 *     bun scripts/test-discord-role-expiry.ts
 *
 * Only a localhost database whose name ends in "_test" is accepted.
 */
import { installFakeDb, type FakePool } from "./test-fake-db";

for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "SPIRALID_DISCORD_ROLE_EXPIRY",
  "CRON_SECRET",
]) {
  delete process.env[name];
}
process.env.SESSION_SECRET = "test_session_secret_only";
process.env.DISCORD_BOT_TOKEN = "test_bot_token_only_never_real";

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

const { ensureSchema, getDb } = await import("../lib/db");
const maybeDb = getDb();
if (!maybeDb) throw new Error("no test database");
const db = maybeDb;
if (realDbUrl) await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await ensureSchema(db);

const { createIdentity, hashSubject, linkAccount } = await import("../lib/auth-identity");
const { encryptField } = await import("../lib/crypto");
const { recordGrant, setGuildConfig } = await import("../lib/discord");
const { recordVerification } = await import("../lib/verification");
const { GRACE_DAYS, MAX_REMOVALS_PER_RUN, roleExpiryMode, runRoleExpiry } = await import("../lib/discord-role-expiry");
const { GET } = await import("../app/api/discord/role-expiry/route");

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

const removals: string[] = [];
let discordCalls = 0;
globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  if (!String(input).startsWith("https://discord.com/")) throw new Error(`unexpected network call: ${String(input)}`);
  discordCalls++;
  if (init?.method === "DELETE") removals.push(String(input).split("/members/")[1].split("/")[0]);
  return new Response(null, { status: 204 });
}) as typeof fetch;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
/** A run that many days from now, after the grants made above it. */
const at = (days: number) => () => NOW + days * DAY + 60_000;
let seq = 0;
const newId = () => String(BigInt("600000000000000000") + BigInt(++seq));
const GUILD = newId();
await setGuildConfig(GUILD, newId(), 50, true, newId());

async function walletMember(opts: { ageDays: number | null; checkExpires: Date | null; createdAt?: Date }): Promise<string> {
  const address = `0x${(++seq).toString(16).padStart(40, "0")}`;
  const passId = `spiral_expiry_test_${seq}`;
  const createdAt = opts.createdAt ?? new Date(NOW);
  if (fake) {
    fake.seedPass(passId, { address, score: 0.8, isVerified: true, updatedAt: new Date(NOW), createdAt });
    fake.seedWalletVerification(address, { identityId: `identity-${seq}`, ageDays: opts.ageDays, humanCheckExpiresAt: opts.checkExpires });
  } else {
    await db.query(
      "INSERT INTO v2_users (address, score, is_verified, created_at, updated_at) VALUES ($1, 0.8, true, $2, now())",
      [address, createdAt],
    );
    await db.query("INSERT INTO v2_passes (id, address) VALUES ($1, $2)", [passId, address]);
    const identity = await createIdentity();
    await linkAccount(identity.id, "wallet", hashSubject(address), "0x…", { secret: encryptField(address) });
    await recordVerification(identity.id, { method: "wallet", evidence: opts.ageDays === null ? {} : { ageDays: opts.ageDays } });
    if (opts.checkExpires) await recordVerification(identity.id, { method: "antibot", expiresAt: opts.checkExpires });
  }
  const userId = newId();
  await recordGrant(GUILD, userId, passId);
  return userId;
}
async function socialMember(updatedAt: Date, sealed = true): Promise<string> {
  const userId = newId();
  const id = `spiral_social_expiry_${seq}`;
  if (fake) {
    fake.seedSocialPass({
      id, provider: "discord", providerUserId: userId, score: 0.3, sealed, signals: null, isPublic: false,
      createdAt: updatedAt, updatedAt, lastCompleteAt: updatedAt,
    });
  } else {
    await db.query(
      "INSERT INTO v2_social_passes (id, provider, provider_user_id, is_sealed, updated_at) VALUES ($1, 'discord', $2, $3, $4)",
      [id, encryptField(userId), sealed, updatedAt],
    );
  }
  await recordGrant(GUILD, userId, id);
  return userId;
}

// --- the switch -------------------------------------------------------------
check("off when unset", roleExpiryMode({} as NodeJS.ProcessEnv) === "off");
check("off for an unknown value", roleExpiryMode({ SPIRALID_DISCORD_ROLE_EXPIRY: "true" } as unknown as NodeJS.ProcessEnv) === "off");
check("report and enforce are the two other modes", ["report", "enforce"].every((mode) =>
  roleExpiryMode({ SPIRALID_DISCORD_ROLE_EXPIRY: mode } as unknown as NodeJS.ProcessEnv) === mode));

const soon = new Date(NOW + 100 * DAY);
const past = new Date(NOW - DAY);
await walletMember({ ageDays: 200, checkExpires: soon });
await walletMember({ ageDays: null, checkExpires: null, createdAt: new Date("2026-01-01T00:00:00Z") });
await socialMember(new Date(NOW - 5 * DAY));
const expired = await walletMember({ ageDays: 200, checkExpires: past });
const staleSocial = await socialMember(new Date(NOW - 40 * DAY));
await walletMember({ ageDays: null, checkExpires: soon });
const orphan = newId();
await recordGrant(GUILD, orphan, "spiral_no_such_pass");

const call = async (secret?: string) => {
  const res = await GET(new Request("https://app.test/api/discord/role-expiry", {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  }));
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};
check("no secret configured: refused", (await call("anything")).status === 401);
process.env.CRON_SECRET = "test-cron-secret";
check("wrong secret: refused", (await call("nope")).status === 401);
const off = await call("test-cron-secret");
check("by default the daily call does nothing", off.status === 200 && off.json.mode === "off" && !("checked" in off.json) && discordCalls === 0, off);

// --- report -------------------------------------------------------------------
process.env.SPIRALID_DISCORD_ROLE_EXPIRY = "report";
const { json: report } = await call("test-cron-secret");
check("report counts valid, expired and unknown", report.checked === 7 && report.valid === 3 && report.expired === 2 && report.unknown === 2, report);
check("report says why", JSON.stringify(Object.entries(report.expiredByReason as object).sort()) === '[["human-check",1],["social-recheck",1]]', report);
check("report holds no ids", ![expired, staleSocial, GUILD, orphan].some((id) => JSON.stringify(report).includes(id)));
const clocks = async () => {
  const { rows } = await db.query<{ expiry_seen_at: Date | null }>(
    "SELECT guild_id, discord_user_id, pass_id, granted_at, expiry_seen_at FROM v2_discord_grants",
  );
  return rows.filter((row) => row.expiry_seen_at).length;
};
check("report changes nothing", discordCalls === 0 && (await clocks()) === 0);
await runRoleExpiry(db, "report", at(30));
check("report never removes, however old", discordCalls === 0 && (await clocks()) === 0);

// --- enforce ------------------------------------------------------------------
const first = await runRoleExpiry(db, "enforce", at(0));
check("the first enforce run removes nobody", first.removed === 0 && first.inGrace === 2 && removals.length === 0, first);
const inside = await runRoleExpiry(db, "enforce", at(GRACE_DAYS - 1));
check("nor any run inside the grace period", inside.removed === 0 && inside.inGrace === 2 && removals.length === 0, inside);

// This member verifies again before the grace period ends.
if (fake) for (const row of fake.socialPasses.values()) { if (row.providerUserId === staleSocial) row.updatedAt = new Date(NOW); }
else await db.query("UPDATE v2_social_passes SET updated_at = now()");
const after = await runRoleExpiry(db, "enforce", at(GRACE_DAYS + 1));
check("after it, only the member still expired loses the role", after.removed === 1 && new Set(removals).size === 1 && removals[0] === expired, { after, removals });
check("unknown grants are left alone", after.unknown === 2 && !removals.includes(orphan), after);
check("the clock of a member who verified again is cleared", (await clocks()) === 0);

// --- failures and the cap -------------------------------------------------------
removals.length = 0;
await walletMember({ ageDays: 200, checkExpires: past });
await runRoleExpiry(db, "enforce", at(0));
const broken = new Proxy(db, {
  get(target, key) {
    if (key !== "query") return Reflect.get(target, key);
    return (sql: string, params?: unknown[]) =>
      /FROM v2_passes|FROM v2_social_passes/.test(sql) ? Promise.reject(new Error("read failed")) : target.query(sql, params);
  },
});
const outage = await runRoleExpiry(broken, "enforce", at(20));
check("a failed read never costs a role", outage.removed === 0 && outage.expired === 0 && outage.unknown === outage.checked && removals.length === 0, outage);

for (let i = 0; i < MAX_REMOVALS_PER_RUN + 5; i++) await walletMember({ ageDays: 200, checkExpires: past });
await runRoleExpiry(db, "enforce", at(0));
const capped = await runRoleExpiry(db, "enforce", at(8));
check("one run removes at most the cap", capped.removed === MAX_REMOVALS_PER_RUN, capped);
const rest = await runRoleExpiry(db, "enforce", at(9));
check("the next run continues", rest.removed === 6, rest);

console.log(`\n${passed} passed, ${failed} failed (${realDbUrl ? "local Postgres" : "in-memory database"})`);
process.exit(failed > 0 ? 1 : 0);
