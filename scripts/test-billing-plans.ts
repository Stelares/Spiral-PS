/**
 * Plan lifecycle tests: who may activate a paid order, which plan a
 * server ends up with, and what each Stripe event does to it.
 *
 * Drives the real webhook and claim routes with signed test events.
 * Default: in-memory database, no network, no Stripe or Discord
 * account. The same checks also run against a real local Postgres,
 * which is wiped first. CI runs both:
 *
 *   BILLING_TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/billing_test \
 *     bun scripts/test-billing-plans.ts
 *
 * Only a localhost database whose name ends in "_test" is accepted.
 */
import { mock } from "bun:test";
import { createHmac } from "node:crypto";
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
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_only_never_real";
process.env.SESSION_SECRET = "test_session_secret_only";
process.env.DISCORD_BOT_TOKEN = "test_bot_token_only_never_real";
process.env.VERCEL = "1";

const realDbUrl = process.env.BILLING_TEST_DATABASE_URL;
let fake: FakePool | null = null;
if (realDbUrl) {
  const parsed = new URL(realDbUrl);
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || !parsed.pathname.endsWith("_test")) {
    throw new Error("BILLING_TEST_DATABASE_URL must be a localhost database named *_test");
  }
  process.env.DATABASE_URL = realDbUrl;
} else {
  fake = installFakeDb();
}

const { ensureSchema, getDb } = await import("../lib/db");
const db = getDb();
if (!db) throw new Error("no test database");
if (realDbUrl) await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await ensureSchema(db);

let session: { identityId: string } | null = null;
const realSession = await import("../lib/session");
mock.module("../lib/session", () => ({ ...realSession, getSession: async () => session }));

const { POST: webhookPost } = await import("../app/api/stripe/webhook/route");
const { POST: claimPost } = await import("../app/api/stripe/claim/route");
const { signGuildCheckoutToken } = await import("../lib/stripe");
const { getGuildPlan, setGuildPlan } = await import("../lib/plans");
const { createIdentityLink } = await import("../lib/discord");
const { logAdminAction } = await import("../lib/admin");
const { discordDbHash, encryptField } = await import("../lib/crypto");

const DISCORD_ADMIN = "999999999999999999";
const DISCORD_MEMBER = "888888888888888888";
await createIdentityLink(DISCORD_ADMIN, "identity-admin");
await createIdentityLink(DISCORD_MEMBER, "identity-member");
const asAdmin = () => { session = { identityId: "identity-admin" }; };
const asMember = () => { session = { identityId: "identity-member" }; };
const asUnlinked = () => { session = { identityId: "identity-unlinked" }; };
const signedOut = () => { session = null; };

let discordUp = true;
/** Runs once, when the next question reaches Discord. */
let whileAskingDiscord: (() => Promise<unknown>) | null = null;
globalThis.fetch = (async (input: unknown) => {
  const url = String(typeof input === "string" ? input : (input as { url?: string }).url ?? "");
  if (!url.startsWith("https://discord.com/api/v10/guilds/")) throw new Error(`unexpected network call: ${url}`);
  const pause = whileAskingDiscord;
  whileAskingDiscord = null;
  await pause?.();
  if (!discordUp) throw new Error("discord down (stub)");
  const id = url.split("/").pop() ?? "";
  if (!/^\d+$/.test(id)) throw new Error("the guild id sent to Discord is not a raw id");
  if (url.includes("/permissions/member/")) {
    return Response.json({ permissions: id === DISCORD_ADMIN ? "32" : "0" });
  }
  return Response.json({ id, name: "Test guild", owner_id: "111111111111111111" });
}) as typeof fetch;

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

let seq = 0;
const newGuild = () => String(BigInt("500000000000000000") + BigInt(++seq));
const nextIp = () => `10.1.${Math.floor(++seq / 250)}.${(seq % 250) + 1}`;
const EMAIL = "buyer@example.com";
const T0 = Math.floor(Date.now() / 1000) - 3600;

async function event(
  type: string,
  object: Record<string, unknown>,
  created = T0 + ++seq,
  id = `evt_${++seq}`,
): Promise<Response> {
  const body = JSON.stringify({ id, type, created, data: { object } });
  const t = String(Math.floor(Date.now() / 1000));
  const v1 = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET as string).update(`${t}.${body}`).digest("hex");
  return webhookPost(
    new Request("https://app.test/api/stripe/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature": `t=${t},v1=${v1}`,
        "x-forwarded-for": nextIp(),
        "x-vercel-id": "test",
      },
      body,
    }),
  );
}

/** A checkout session object; `guild` adds the signed server binding. */
function checkout(name: string, plan: string, opts: { guild?: string; status?: string; created?: number } = {}) {
  const oneTime = plan === "campaign";
  return {
    id: `cs_test_${name}`,
    metadata: { plan },
    customer_details: { email: EMAIL },
    payment_status: opts.status ?? "paid",
    subscription: oneTime ? null : `sub_${name}`,
    payment_intent: oneTime ? `pi_${name}` : null,
    ...(opts.guild ? { client_reference_id: signGuildCheckoutToken(opts.guild) } : {}),
  };
}
const buy = (name: string, plan: string, opts: { guild?: string; status?: string } = {}) =>
  event("checkout.session.completed", checkout(name, plan, opts));

async function claim(name: string, guild: string, email = EMAIL) {
  // Claims are limited per checkout; the limit has its own tests.
  if (fake) fake.rateLimits.clear();
  else await db!.query("DELETE FROM v2_rate_limits");
  const res = await claimPost(
    new Request("https://www.spiralid.com/api/stripe/claim", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://www.spiralid.com",
        "x-forwarded-for": nextIp(),
        "x-vercel-id": "test",
      },
      body: JSON.stringify({ session_id: `cs_test_${name}`, guild_id: guild, email }),
    }),
  );
  const json = (await res.json()) as {
    data?: { plan?: string; endsAt?: string | null };
    error?: { code?: string };
  };
  return { status: res.status, code: json.error?.code, plan: json.data?.plan, endsAt: json.data?.endsAt };
}
const planOf = async (guild: string) => (await getGuildPlan(guild)).plan;

async function boundGuild(name: string): Promise<string | null> {
  const { rows } = await db!.query<{ guild_id_hash: string | null }>(
    "SELECT guild_id_hash FROM v2_stripe_orders WHERE session_id = $1",
    [`cs_test_${name}`],
  );
  return rows[0]?.guild_id_hash ?? null;
}

/** An order as the previous version stored it: no payment status, no
 *  payment intent, already claimed or not. */
async function seedOldOrder(
  name: string,
  plan: string,
  opts: { guild?: string; claimedAt?: Date; createdAt?: Date } = {},
) {
  const createdAt = opts.createdAt ?? new Date(Date.now() - 86_400_000);
  if (fake) {
    fake.stripeOrders.set(`cs_test_${name}`, {
      plan,
      customerEmail: EMAIL,
      subscriptionId: `sub_${name}`,
      guildId: opts.guild ?? null,
      claimedAt: opts.claimedAt ?? null,
      createdAt,
    });
    return;
  }
  await db!.query(
    `INSERT INTO v2_stripe_orders (session_id, plan, customer_email, subscription_id, guild_id, guild_id_hash, claimed_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      `cs_test_${name}`, plan, EMAIL, `sub_${name}`,
      opts.guild ? encryptField(opts.guild) : null,
      opts.guild ? discordDbHash("guild", opts.guild) : null,
      opts.claimedAt ?? null, createdAt,
    ],
  );
}

/** A plan row as the version before plan sources stored it. */
async function seedOldPlan(guild: string, plan: string, updatedAt: Date) {
  if (fake) {
    fake.guildPlans.set(guild, { plan, endsAt: null, updatedAt });
    return;
  }
  await db!.query(
    `INSERT INTO v2_guild_plans (guild_id, guild_id_hash, plan, updated_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (guild_id_hash) DO UPDATE SET plan = $3, order_session_id = NULL, updated_at = $4`,
    [encryptField(guild), discordDbHash("guild", guild), plan, updatedAt],
  );
}

async function seedEventLog(type: string, receivedAt: Date) {
  const id = `evt_${++seq}`;
  if (fake) fake.seedStripeEvent(id, type, receivedAt);
  else await db!.query("INSERT INTO v2_stripe_events (event_id, event_type, received_at) VALUES ($1, $2, $3)", [id, type, receivedAt]);
}

/** What the first request after a deploy does. */
async function deploy() {
  (globalThis as { spiralSchemaReady?: unknown }).spiralSchemaReady = undefined;
  await ensureSchema(db!);
}
const ago = (ms: number) => new Date(Date.now() - ms);
const DAY = 86_400_000;
const cancel = (name: string) => event("customer.subscription.deleted", { id: `sub_${name}`, status: "canceled" });

// ---------- A finished subscription stays finished ----------
{
  const g = newGuild();
  await buy("ended", "community", { guild: g });
  check("checkout with a chosen server activates the plan", (await planOf(g)) === "community");
  await event("customer.subscription.deleted", { id: "sub_ended", status: "canceled" });
  check("the plan ends when the subscription ends", (await planOf(g)) === "free");
  signedOut();
  const again = await claim("ended", g);
  check("an ended subscription cannot be activated again", again.status === 409 && again.code === "ORDER_ENDED", again);
  asAdmin();
  const againAdmin = await claim("ended", g);
  check("not even by an admin of the server", againAdmin.status === 409 && (await planOf(g)) === "free", againAdmin);
}
{
  const g = newGuild();
  await buy("ended-unclaimed", "community");
  await event("customer.subscription.deleted", { id: "sub_ended-unclaimed", status: "canceled" });
  asAdmin();
  const res = await claim("ended-unclaimed", g);
  check("a subscription that ended before it was claimed cannot be claimed", res.code === "ORDER_ENDED" && (await planOf(g)) === "free", res);
}
{
  const g = newGuild();
  await event("customer.subscription.deleted", { id: "sub_early", status: "canceled" });
  await buy("early", "community", { guild: g });
  check("an end event that arrives before the checkout event still counts", (await planOf(g)) === "free");
}
{
  const g = newGuild();
  await seedOldOrder("old-ended", "community", { guild: g, claimedAt: new Date(Date.now() - 3_600_000) });
  await setGuildPlan(g, "free", null);
  signedOut();
  const res = await claim("old-ended", g);
  check("an order ended before this version cannot be activated again", res.code === "ORDER_ENDED" && (await planOf(g)) === "free", res);
}

// ---------- Only an admin of the server activates an order on it ----------
{
  const g = newGuild();
  await buy("who", "community");
  signedOut();
  const anon = await claim("who", g);
  check("signed out: asked to link Discord first", anon.status === 403 && anon.code === "DISCORD_LINK_REQUIRED", anon);
  asUnlinked();
  const unlinked = await claim("who", g);
  check("no linked Discord: asked to link it first", unlinked.code === "DISCORD_LINK_REQUIRED", unlinked);
  asMember();
  const member = await claim("who", g);
  check("a regular member is refused", member.status === 403 && member.code === "NOT_AN_ADMIN", member);
  asAdmin();
  discordUp = false;
  const down = await claim("who", g);
  check("Discord unreachable: try again later, nothing activated", down.status === 503 && down.code === "DISCORD_UNAVAILABLE", down);
  discordUp = true;
  check("none of those used up the order", (await boundGuild("who")) === null && (await planOf(g)) === "free");
  const wrongEmail = await claim("who", g, "other@example.com");
  check("the checkout email is still required", wrongEmail.code === "EMAIL_MISMATCH", wrongEmail);
  const ok = await claim("who", g);
  check("an admin with the right email activates it", ok.status === 200 && ok.plan === "community" && (await planOf(g)) === "community", ok);
  const repeat = await claim("who", g);
  check("claiming again for the same server is harmless", repeat.status === 200 && repeat.plan === "community", repeat);
  const other = await claim("who", newGuild());
  check("the order cannot move to another server", other.status === 409 && other.code === "GUILD_MISMATCH", other);
}
{
  const g = newGuild();
  await buy("bound-check", "community", { guild: g });
  asMember();
  const member = await claim("bound-check", g);
  check("a linked non-admin is refused on a server chosen at checkout", member.code === "NOT_AN_ADMIN", member);
  signedOut();
  const anon = await claim("bound-check", g);
  check("the buyer can confirm a server chosen at checkout without signing in", anon.status === 200, anon);
}

// ---------- An active plan is never lowered or replaced ----------
{
  const g = newGuild();
  await buy("top", "platform", { guild: g });
  await buy("low", "community");
  asAdmin();
  const res = await claim("low", g);
  check("a lower order is refused on a server with a better plan", res.status === 409 && res.code === "PLAN_ALREADY_ACTIVE", res);
  check("the better plan stays", (await planOf(g)) === "platform");
  check("the refused order can still be used elsewhere", (await boundGuild("low")) === null);
  const elsewhere = newGuild();
  check("and it works there", (await claim("low", elsewhere)).status === 200 && (await planOf(elsewhere)) === "community");
}
{
  const g = newGuild();
  await setGuildPlan(g, "platform", null);
  await buy("auto-low", "community", { guild: g });
  check("a checkout never lowers a plan set by hand", (await planOf(g)) === "platform");
  await event("customer.subscription.deleted", { id: "sub_auto-low", status: "canceled" });
  check("ending that order leaves the plan set by hand", (await planOf(g)) === "platform");
}
{
  const g = newGuild();
  await buy("same-hand", "community", { guild: g });
  await setGuildPlan(g, "community", null);
  await event("customer.subscription.deleted", { id: "sub_same-hand", status: "canceled" });
  check("the same plan set by hand survives the end of the order", (await planOf(g)) === "community");
}
{
  const g = newGuild();
  await buy("base", "community", { guild: g });
  await buy("up", "platform");
  asAdmin();
  const res = await claim("up", g);
  check("an upgrade is applied", res.status === 200 && (await planOf(g)) === "platform", res);
  await event("customer.subscription.deleted", { id: "sub_up", status: "canceled" });
  check("when the upgrade ends, the plan still being paid comes back", (await planOf(g)) === "community");
  await event("customer.subscription.deleted", { id: "sub_base", status: "canceled" });
  check("and Free only after that one ends too", (await planOf(g)) === "free");
}
{
  const g = newGuild();
  await buy("under", "community", { guild: g });
  await buy("over", "platform", { guild: g });
  await event("customer.subscription.deleted", { id: "sub_under", status: "canceled" });
  check("ending a lower order leaves the higher plan alone", (await planOf(g)) === "platform");
}
{
  const g = newGuild();
  await seedOldOrder("old-active", "growth", { guild: g, claimedAt: new Date() });
  await setGuildPlan(g, "growth", null);
  if (fake) fake.guildPlans.set(g, { plan: "growth", endsAt: null });
  else await db.query("UPDATE v2_guild_plans SET order_session_id = NULL WHERE guild_id_hash = $1", [discordDbHash("guild", g)]);
  await event("customer.subscription.deleted", { id: "sub_old-active", status: "canceled" });
  check("a plan activated before this version still ends with its subscription", (await planOf(g)) === "free");
}

// ---------- Failed renewals ----------
{
  const g = newGuild();
  await buy("renew", "growth", { guild: g });
  await event("invoice.payment_failed", { id: "in_1", subscription: "sub_renew" });
  await event("customer.subscription.updated", { id: "sub_renew", status: "past_due" });
  check("the plan stays while Stripe retries a failed renewal", (await planOf(g)) === "growth");
  await event("customer.subscription.updated", { id: "sub_renew", status: "unpaid" }, T0 + 2000);
  check("the plan stops when Stripe gives up on the renewal", (await planOf(g)) === "free");
  signedOut();
  const res = await claim("renew", g);
  check("a paused order cannot be claimed", res.status === 409 && res.code === "ORDER_ON_HOLD", res);
  await event("customer.subscription.updated", { id: "sub_renew", status: "active" }, T0 + 2100);
  check("the plan comes back when the renewal is paid", (await planOf(g)) === "growth");
  await event("customer.subscription.updated", { id: "sub_renew", status: "unpaid" }, T0 + 2050);
  check("an older event delivered late changes nothing", (await planOf(g)) === "growth");
  await event("customer.subscription.deleted", { id: "sub_renew", status: "canceled" }, T0 + 2200);
  await event("customer.subscription.updated", { id: "sub_renew", status: "active" }, T0 + 2300);
  check("nothing brings back a subscription that ended", (await planOf(g)) === "free");
}

// ---------- Refunds and disputes of a one-time payment ----------
{
  const g = newGuild();
  await buy("refund", "campaign", { guild: g });
  check("campaign active with an end date", (await planOf(g)) === "campaign" && (await getGuildPlan(g)).endsAt !== null);
  await event("charge.refunded", { id: "ch_1", payment_intent: "pi_refund", refunded: false, amount_refunded: 100 });
  check("a partial refund keeps the plan", (await planOf(g)) === "campaign");
  await event("charge.refunded", { id: "ch_1", payment_intent: "pi_refund", refunded: true });
  check("a full refund ends the plan", (await planOf(g)) === "free");
  signedOut();
  check("a refunded order cannot be claimed", (await claim("refund", g)).code === "ORDER_ENDED");
}
{
  const g = newGuild();
  await buy("dispute", "campaign", { guild: g });
  await event("charge.dispute.created", { id: "dp_0", payment_intent: "pi_dispute", status: "warning_needs_response" });
  check("a bank inquiry keeps the plan", (await planOf(g)) === "campaign");
  await event("charge.dispute.created", { id: "dp_1", payment_intent: "pi_dispute", status: "needs_response" });
  check("an open dispute pauses the plan", (await planOf(g)) === "free");
  await event("charge.dispute.closed", { id: "dp_1", payment_intent: "pi_dispute", status: "won" });
  check("a won dispute brings it back", (await planOf(g)) === "campaign");
  await event("charge.dispute.created", { id: "dp_2", payment_intent: "pi_dispute", status: "needs_response" });
  await event("charge.dispute.closed", { id: "dp_2", payment_intent: "pi_dispute", status: "lost" });
  await event("charge.dispute.closed", { id: "dp_3", payment_intent: "pi_dispute", status: "won" });
  check("a lost dispute ends it for good", (await planOf(g)) === "free");
}
{
  const res = await event("charge.refunded", { id: "ch_x", payment_intent: "pi_unknown", refunded: true });
  check("a refund of an unknown payment is acknowledged", res.status === 200);
}

// ---------- Payments that settle later ----------
{
  const g = newGuild();
  await buy("later", "community", { guild: g, status: "unpaid" });
  check("an unpaid checkout activates nothing", (await planOf(g)) === "free");
  signedOut();
  check("and cannot be claimed yet", (await claim("later", g)).code === "ORDER_ON_HOLD");
  await event("checkout.session.async_payment_succeeded", { ...checkout("later", "community"), client_reference_id: null });
  check("it activates on the chosen server once paid", (await planOf(g)) === "community");
}
{
  const g = newGuild();
  await buy("never", "community", { guild: g, status: "unpaid" });
  await event("checkout.session.async_payment_failed", checkout("never", "community", { status: "unpaid" }));
  check("a payment that fails later activates nothing", (await planOf(g)) === "free" && (await claim("never", g)).code === "ORDER_ENDED");
}

// ---------- Campaign window ----------
{
  const g = newGuild();
  await seedOldOrder("old-campaign", "campaign", { createdAt: new Date(Date.now() - 31 * 86_400_000) });
  await setGuildPlan(g, "community", null);
  asAdmin();
  const res = await claim("old-campaign", g);
  check("a campaign whose 30 days passed is refused", res.status === 409 && res.code === "CAMPAIGN_ENDED", res);
  check("and leaves the current plan alone", (await planOf(g)) === "community");
}

// ---------- Orders from before the plan lifecycle was stored ----------
{
  const g = newGuild();
  await seedOldOrder("old-paid", "community", { guild: g, claimedAt: ago(DAY) });
  await seedOldPlan(g, "community", ago(DAY));
  await deploy();
  await buy("old-paid-up", "platform", { guild: g });
  check("an old order can be upgraded", (await planOf(g)) === "platform");
  await cancel("old-paid-up");
  check("when the upgrade ends, the old order still being paid comes back", (await planOf(g)) === "community");
  signedOut();
  const res = await claim("old-paid", g);
  check("and its buyer can confirm it", res.status === 200 && res.plan === "community", res);
  await buy("old-paid-up2", "platform", { guild: g });
  await cancel("old-paid");
  await cancel("old-paid-up2");
  check("once the old order ends too, the server goes to Free", (await planOf(g)) === "free");
  check("and it cannot be activated again", (await claim("old-paid", g)).code === "ORDER_ENDED");
}
{
  const g = newGuild();
  await seedOldOrder("old-late", "community", { createdAt: ago(DAY) });
  asAdmin();
  check("an old order that was never activated can still be", (await claim("old-late", g)).status === 200);
  await buy("old-late-up", "platform", { guild: g });
  await cancel("old-late-up");
  check("and comes back after an upgrade ends", (await planOf(g)) === "community");
}
{
  // Ended, then the server got another plan: the old order must not count.
  const g = newGuild();
  await seedOldOrder("old-gone", "growth", { guild: g, claimedAt: ago(2 * DAY), createdAt: ago(2 * DAY) });
  await seedEventLog("customer.subscription.deleted", ago(DAY));
  await seedOldPlan(g, "free", ago(DAY));
  await deploy();
  await buy("after-gone", "community", { guild: g });
  signedOut();
  const res = await claim("old-gone", g);
  check("an old order that ended is refused even after the server got a new plan", res.code === "ORDER_ENDED" && (await planOf(g)) === "community", res);
  await cancel("after-gone");
  check("and does not come back when the new plan ends", (await planOf(g)) === "free");
  await event("customer.subscription.updated", { id: "sub_old-gone", status: "active" });
  check("Stripe saying a subscription is active settles any doubt", (await planOf(g)) === "growth");
}
{
  // The upgrade replaced the old plan before this version was deployed.
  const g = newGuild();
  if (fake) fake.stripeEvents.clear();
  else await db.query("DELETE FROM v2_stripe_events");
  await seedEventLog("checkout.session.completed", ago(3 * DAY));
  await seedOldOrder("old-replaced", "community", { guild: g, claimedAt: ago(2 * DAY), createdAt: ago(2 * DAY) });
  await buy("replacer", "platform", { guild: g });
  await deploy();
  await cancel("replacer");
  check("an old order already replaced counts when no subscription has ended since", (await planOf(g)) === "community");
}

// ---------- A plan set by hand comes back ----------
{
  const g = newGuild();
  await setGuildPlan(g, "community", null);
  await buy("hand-up", "growth", { guild: g });
  await buy("hand-up2", "platform", { guild: g });
  check("a paid upgrade replaces a plan set by hand", (await planOf(g)) === "platform");
  await cancel("hand-up2");
  check("the best plan left takes over", (await planOf(g)) === "growth");
  await event("customer.subscription.updated", { id: "sub_hand-up", status: "unpaid" }, T0 + 3000);
  check("then the plan set by hand comes back", (await planOf(g)) === "community");
  await event("customer.subscription.updated", { id: "sub_hand-up", status: "active" }, T0 + 3100);
  check("a renewal paid late restores the upgrade", (await planOf(g)) === "growth");
  await cancel("hand-up");
  check("and the plan set by hand is still there after it ends", (await planOf(g)) === "community");
  await buy("hand-same", "community", { guild: g });
  await cancel("hand-same");
  check("it is still a plan set by hand", (await planOf(g)) === "community");
}
{
  const g = newGuild();
  await setGuildPlan(g, "community", null);
  await buy("hand-off", "platform", { guild: g });
  await setGuildPlan(g, "free", null);
  await buy("hand-off2", "growth", { guild: g });
  await cancel("hand-off");
  await cancel("hand-off2");
  check("a plan the owner removed does not come back", (await planOf(g)) === "free");
}
{
  const g = newGuild();
  await setGuildPlan(g, "growth", new Date(Date.now() + 400));
  await buy("hand-short", "platform", { guild: g });
  await new Promise((resolve) => setTimeout(resolve, 450));
  await cancel("hand-short");
  check("a plan set by hand does not come back after its end date", (await planOf(g)) === "free");
}
{
  const g = newGuild();
  await seedOldPlan(g, "community", ago(DAY));
  await buy("old-hand-same", "community", { guild: g });
  await cancel("old-hand-same");
  check("an old plan no order can have given survives an order for the same plan", (await planOf(g)) === "community");
  await buy("old-hand-up", "platform", { guild: g });
  await cancel("old-hand-up");
  check("and comes back after an upgrade", (await planOf(g)) === "community");
}
{
  const g = newGuild();
  await seedOldOrder("old-logged", "community", { guild: g, claimedAt: ago(DAY), createdAt: ago(DAY) });
  await seedOldPlan(g, "community", ago(1000));
  await logAdminAction({ identityId: "owner", action: "guild_plan.set", target: g, after: { plan: "community", endsAt: null } });
  await cancel("old-logged");
  check("an old plan the admin log shows was set by hand stays", (await planOf(g)) === "community");
}
{
  const g = newGuild();
  await seedOldOrder("old-unsure", "community", { guild: g, claimedAt: ago(2 * DAY), createdAt: ago(2 * DAY) });
  await seedOldPlan(g, "community", ago(DAY));
  await cancel("old-unsure");
  check("an old plan that an order may have given ends with that order", (await planOf(g)) === "free");
}

// ---------- An event is applied completely and once ----------
{
  const g = newGuild();
  asAdmin();
  const early: Awaited<ReturnType<typeof claim>>[] = [];
  whileAskingDiscord = async () => {
    early.push(await claim("not-yet", g));
  };
  await buy("not-yet", "community", { guild: g, status: "unpaid" });
  check("a pending payment cannot be activated while it is being recorded", early[0]?.status === 404 && (await planOf(g)) === "free", early);
  check("nor afterwards", (await claim("not-yet", g)).code === "ORDER_ON_HOLD");
}
{
  const g = newGuild();
  whileAskingDiscord = () => new Promise(() => undefined);
  void event("checkout.session.completed", checkout("cut", "community", { guild: g }), T0, "evt_cut");
  while (whileAskingDiscord) await new Promise((resolve) => setTimeout(resolve, 5));
  const retry = await event("checkout.session.completed", checkout("cut", "community", { guild: g }), T0, "evt_cut");
  check("an event that was cut short is processed on the retry", retry.status === 200 && (await planOf(g)) === "community");
  await setGuildPlan(g, "free", null);
  const again = (await (await event("checkout.session.completed", checkout("cut", "community", { guild: g }), T0, "evt_cut")).json()) as { data?: { duplicate?: boolean } };
  check("a finished event is not applied again", again.data?.duplicate === true && (await planOf(g)) === "free", again);
}
{
  const g = newGuild();
  const send = () => event("checkout.session.completed", checkout("twice", "growth", { guild: g }), T0, "evt_twice");
  const answers = (await Promise.all((await Promise.all([send(), send(), send()])).map((res) => res.json()))) as { data?: { duplicate?: boolean } }[];
  check(
    "deliveries at the same moment: one applies, the others are duplicates",
    answers.filter((a) => a.data?.duplicate).length === 2 && (await planOf(g)) === "growth",
    answers,
  );
}

// ---------- Concurrency ----------
{
  await buy("race", "community");
  const [a, b] = [newGuild(), newGuild()];
  asAdmin();
  const results = await Promise.all([claim("race", a), claim("race", b)]);
  check("two servers claiming one order: exactly one wins", results.map((r) => r.status).sort().join() === "200,409", results);
  const plans = [await planOf(a), await planOf(b)].sort().join();
  check("and only that one has the plan", plans === "community,free", plans);
}
{
  const g = newGuild();
  await buy("race-low", "community");
  await buy("race-high", "platform");
  asAdmin();
  await Promise.all([claim("race-high", g), claim("race-low", g)]);
  check("two orders claimed at once for one server: the better plan stays", (await planOf(g)) === "platform");
}
{
  const g = newGuild();
  await buy("race-end", "community");
  asAdmin();
  await Promise.all([claim("race-end", g), event("customer.subscription.deleted", { id: "sub_race-end", status: "canceled" })]);
  check("claiming while the subscription ends never leaves the plan active", (await planOf(g)) === "free");
}

console.log(`\n${passed} passed, ${failed} failed (${realDbUrl ? "local Postgres" : "in-memory"})`);
process.exit(failed ? 1 : 0);
