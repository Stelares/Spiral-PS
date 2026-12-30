/**
 * Stripe webhook -> claim sandbox — simulated events only, no Stripe
 * account, no network, no real money, no secrets.
 *
 * Drives the REAL route handlers (app/api/stripe/webhook/route.ts,
 * app/api/stripe/claim/route.ts and app/api/stripe/guild-check/route.ts)
 * with signed test payloads (HMAC with a throwaway in-script secret,
 * exactly the way Stripe signs) and a fake in-memory Postgres pool
 * (scripts/test-fake-db.ts) installed as lib/db's cached pool. Discord
 * is stubbed at the fetch layer (no bot, no network): the stub
 * answers GET /guilds/{id} and
 * GET /guilds/{id}/permissions/member/{user} the way the real API
 * does. What this proves is the handler logic end to end; what it
 * does NOT prove is the live Stripe dashboard, the real Payment
 * Links, the real Discord API, or a real Postgres — those need the
 * first real purchase and a live check, and are labelled as such in
 * the report.
 *
 * Run: bun scripts/test-stripe-sandbox.ts
 */
import { mock } from "bun:test";
import { createHmac } from "node:crypto";
import { installFakeDb } from "./test-fake-db";

// No real database, no real secrets — deterministic test env.
for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
]) {
  delete process.env[name];
}
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_sandbox_only_never_real";
process.env.SESSION_SECRET = "test_guild_checkout_secret_only";
process.env.DISCORD_BOT_TOKEN = "test_bot_token_only_never_real";
process.env.STRIPE_PAYMENT_LINK_COMMUNITY = "https://buy.stripe.com/test_community";
process.env.STRIPE_PAYMENT_LINK_CAMPAIGN = "https://buy.stripe.com/test_campaign";
process.env.STRIPE_PAYMENT_LINK_PLATFORM = "https://buy.stripe.com/test_platform";
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
// P2-3 — simulate requests arriving through the Vercel edge so
// x-forwarded-for is trusted (see lib/http.ts clientIp).
process.env.VERCEL = "1";

const db = installFakeDb();

// The buyer in this file is signed in and linked to DISCORD_ADMIN,
// an admin of every stubbed server. Who may claim is covered in
// scripts/test-billing-plans.ts.
let session: { identityId: string } | null = { identityId: "identity-admin" };
const realSession = await import("../lib/session");
mock.module("../lib/session", () => ({ ...realSession, getSession: async () => session }));

const { POST: webhookPost } = await import("../app/api/stripe/webhook/route");
const { POST: claimPost } = await import("../app/api/stripe/claim/route");
const { POST: guildCheckPost } = await import("../app/api/stripe/guild-check/route");
const { signGuildCheckoutToken } = await import("../lib/stripe");
const { decryptField } = await import("../lib/crypto");
const { getGuildAdminStatus, isBotInGuild } = await import("../lib/discord");

// ---------- Discord stub (fetch layer, no bot, no network) ----------
// Answers the two bot-token reads the guild flow uses, the way the
// real API does: GET /guilds/{id} (guild + owner_id; 404 when the
// bot is not in the guild) and GET /guilds/{id}/permissions/member/
// {user} (Discord-computed permissions bitfield). The stub's owner
// is 111111111111111111; 999999999999999999 is an admin (Manage
// Server, 0x20); every other member has no permissions.
const DISCORD_OWNER = "111111111111111111";
const DISCORD_ADMIN = "999999999999999999";
const DISCORD_MEMBER = "888888888888888888";
db.identityLinks.set(DISCORD_ADMIN, { identityId: "identity-admin", createdAt: new Date() });
let discordMode: "ok" | "guild-404" | "member-404" | "throw" = "ok";
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: unknown) => {
  const url = String(
    typeof input === "string" ? input : (input as { url?: string }).url ?? "",
  );
  if (url.startsWith("https://discord.com/api/v10/guilds/")) {
    if (discordMode === "throw") throw new Error("discord down (stub)");
    if (url.includes("/permissions/member/")) {
      if (discordMode === "member-404") {
        return new Response("{}", { status: 404 });
      }
      const userId = url.split("/").pop() ?? "";
      return Response.json({ permissions: userId === DISCORD_ADMIN ? "32" : "0" });
    }
    if (discordMode === "guild-404") {
      return new Response("{}", { status: 404 });
    }
    const guildId = url.split("/").pop() ?? "";
    return Response.json({ id: guildId, name: `Guild ${guildId}`, owner_id: DISCORD_OWNER });
  }
  return realFetch(input as never, init as never);
}) as typeof fetch;

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, extra = "") {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name} ${extra}`);
    process.exitCode = 1;
  }
}

const SECRET = process.env.STRIPE_WEBHOOK_SECRET as string;
let ipCounter = 0;
const nextIp = () => `10.0.0.${++ipCounter}`;

function sign(body: string, timestamp = String(Math.floor(Date.now() / 1000))): string {
  const sig = createHmac("sha256", SECRET).update(`${timestamp}.${body}`, "utf8").digest("hex");
  return `t=${timestamp},v1=${sig}`;
}

async function postWebhook(
  event: Record<string, unknown>,
  opts: { signature?: string; rawBody?: string } = {},
): Promise<Response> {
  const rawBody = opts.rawBody ?? JSON.stringify(event);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": nextIp(), "x-vercel-id": "dpl_test-only",
  };
  if (opts.signature !== undefined) headers["stripe-signature"] = opts.signature;
  else headers["stripe-signature"] = sign(rawBody);
  return webhookPost(
    new Request("https://www.spiralid.com/api/stripe/webhook", {
      method: "POST",
      headers,
      body: rawBody,
    }),
  );
}

async function postClaim(body: Record<string, unknown>): Promise<Response> {
  return claimPost(
    new Request("https://www.spiralid.com/api/stripe/claim", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://www.spiralid.com",
        "x-forwarded-for": nextIp(), "x-vercel-id": "dpl_test-only",
      },
      body: JSON.stringify(body),
    }),
  );
}

async function postGuildCheck(body: Record<string, unknown>): Promise<Response> {
  return guildCheckPost(
    new Request("https://www.spiralid.com/api/stripe/guild-check", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://www.spiralid.com",
        "x-forwarded-for": nextIp(), "x-vercel-id": "dpl_test-only",
      },
      body: JSON.stringify(body),
    }),
  );
}

function checkoutEvent(
  eventId: string,
  session: Record<string, unknown>,
): Record<string, unknown> {
  return { id: eventId, type: "checkout.session.completed", data: { object: session } };
}

const GUILD_A = "1582737720625860640";
const GUILD_B = "222222222222222222";
const GUILD_C = "333333333333333333";
const GUILD_D = "444444444444444444";
const GUILD_E = "555555555555555555";
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- 1. Live-link shape: metadata.plan (not spiral_plan) ----------
const session1 = {
  id: "cs_test_community_1",
  metadata: { plan: "community" },
  customer_details: { email: "buyer@example.com" },
  subscription: "sub_test_community_1",
};
const res1 = await postWebhook(checkoutEvent("evt_sandbox_1", session1));
const json1 = (await res1.json()) as { success?: boolean; data?: { received?: boolean } };
check("checkout.completed with metadata.plan records the order", res1.status === 200 && json1.data?.received === true, `status=${res1.status}`);
const order1 = db.order("cs_test_community_1");
check(
  "order recorded with plan + email + subscription",
  order1?.plan === "community" &&
    // P2-5: the stored email is ciphertext now (enc:v1:...), never
    // plaintext — the claim below proves it still decrypts to the
    // buyer address.
    (order1?.customerEmail?.startsWith("enc:v1:") ?? false) &&
    decryptField(order1?.customerEmail ?? "") === "buyer@example.com" &&
    order1?.subscriptionId === "sub_test_community_1",
  JSON.stringify(order1),
);
check("no guild auto-assigned without guild_id", order1?.guildId === null);
check("guild still Free before claim", db.guildPlan(GUILD_A).plan === "free");
check("90-day prune SQL issued after success", db.queries.some((q) => q.includes("interval '90 days'")));

// ---------- 2. Duplicate delivery is a no-op ----------
const createdAt1 = order1?.createdAt.getTime();
const resDup = await postWebhook(checkoutEvent("evt_sandbox_1", session1));
const jsonDup = (await resDup.json()) as { data?: { duplicate?: boolean } };
check("duplicate event acknowledged as duplicate", resDup.status === 200 && jsonDup.data?.duplicate === true);
check("duplicate does not re-record the order", db.order("cs_test_community_1")?.createdAt.getTime() === createdAt1);

// ---------- 3-7. Claim flow ----------
const claimOk = await postClaim({ session_id: "cs_test_community_1", guild_id: GUILD_A, email: "buyer@example.com" });
const claimOkJson = (await claimOk.json()) as { success?: boolean; data?: { plan?: string; guildId?: string } };
check("claim with correct session+email activates", claimOk.status === 200 && claimOkJson.data?.plan === "community" && claimOkJson.data?.guildId === GUILD_A, `status=${claimOk.status}`);
check("guild plan is community after claim", db.guildPlan(GUILD_A).plan === "community");

const claimBadEmail = await postClaim({ session_id: "cs_test_community_1", guild_id: GUILD_A, email: "someone-else@example.com" });
const claimBadEmailJson = (await claimBadEmail.json()) as { error?: { code?: string } };
check("claim with wrong email rejected", claimBadEmail.status === 403 && claimBadEmailJson.error?.code === "EMAIL_MISMATCH", `status=${claimBadEmail.status}`);

const claimMissing = await postClaim({ session_id: "cs_test_nope", guild_id: GUILD_A, email: "buyer@example.com" });
const claimMissingJson = (await claimMissing.json()) as { error?: { code?: string } };
check("claim with unknown session rejected", claimMissing.status === 404 && claimMissingJson.error?.code === "ORDER_NOT_FOUND", `status=${claimMissing.status}`);

const claimSecondGuild = await postClaim({ session_id: "cs_test_community_1", guild_id: GUILD_B, email: "buyer@example.com" });
const claimSecondGuildJson = (await claimSecondGuild.json()) as { error?: { code?: string } };
check(
  "claim on a second guild rejected",
  claimSecondGuild.status === 409 &&
    (claimSecondGuildJson.error?.code === "ALREADY_CLAIMED" || claimSecondGuildJson.error?.code === "GUILD_MISMATCH"),
  `status=${claimSecondGuild.status} code=${claimSecondGuildJson.error?.code}`,
);
check("plan stays on the first guild", db.guildPlan(GUILD_A).plan === "community" && db.guildPlan(GUILD_B).plan === "free");

const claimAgain = await postClaim({ session_id: "cs_test_community_1", guild_id: GUILD_A, email: "buyer@example.com" });
check("re-claim to the same guild is idempotent", claimAgain.status === 200, `status=${claimAgain.status}`);

// ---------- 7b. P2-5: legacy plaintext row still claims ----------
// Rows written before field encryption store the email in plaintext.
// decryptField passes those through unchanged, so a buyer whose
// order predates the fix claims with the same session+email proof.
// Seeded directly in the fake DB: no webhook writes plaintext anymore.
// A fresh guild id: GUILD_C must still be Free for section 9 below.
const GUILD_LEGACY = "666666666666666666";
db.stripeOrders.set("cs_test_legacy_1", {
  plan: "community",
  customerEmail: "legacy@example.com",
  subscriptionId: null,
  guildId: null,
  claimedAt: null,
  createdAt: new Date(),
});
const claimLegacy = await postClaim({ session_id: "cs_test_legacy_1", guild_id: GUILD_LEGACY, email: "legacy@example.com" });
check("legacy plaintext email still claims", claimLegacy.status === 200, `status=${claimLegacy.status}`);
const claimLegacyBad = await postClaim({ session_id: "cs_test_legacy_1", guild_id: GUILD_LEGACY, email: "someone-else@example.com" });
const claimLegacyBadJson = (await claimLegacyBad.json()) as { error?: { code?: string } };
check("legacy row still rejects a wrong email", claimLegacyBad.status === 403 && claimLegacyBadJson.error?.code === "EMAIL_MISMATCH", `status=${claimLegacyBad.status}`);

// ---------- 8. Legacy metadata key + campaign window ----------
const resCampaign = await postWebhook(
  checkoutEvent("evt_sandbox_2", {
    id: "cs_test_campaign_1",
    metadata: { spiral_plan: "campaign" },
    customer_details: { email: "campaign@example.com" },
  }),
);
check("legacy metadata.spiral_plan still accepted", resCampaign.status === 200 && db.order("cs_test_campaign_1")?.plan === "campaign");
const campaignCreated = db.order("cs_test_campaign_1")?.createdAt.getTime() ?? 0;
const claimCampaign = await postClaim({ session_id: "cs_test_campaign_1", guild_id: GUILD_B, email: "campaign@example.com" });
const claimCampaignJson = (await claimCampaign.json()) as { data?: { plan?: string; endsAt?: string | null } };
const endsAtMs = claimCampaignJson.data?.endsAt ? new Date(claimCampaignJson.data.endsAt).getTime() : 0;
check(
  "campaign claim runs 30 days from payment",
  claimCampaign.status === 200 && claimCampaignJson.data?.plan === "campaign" &&
    Math.abs(endsAtMs - campaignCreated - 30 * DAY_MS) < 5000,
  `endsAt=${claimCampaignJson.data?.endsAt}`,
);
check("guild plan is campaign with an end date", db.guildPlan(GUILD_B).plan === "campaign" && db.guildPlan(GUILD_B).endsAt !== null);

// ---------- 9. metadata.guild_id is NOT trusted for auto-assign ----------
// Static Payment Link metadata is identical for every buyer, so a
// per-buyer guild_id there proves nothing about who chose it. The
// webhook trusts ONLY a signed token in client_reference_id now.
// The order is still recorded unbound and the legacy claim
// (by an admin, with the checkout email) still activates it.
const resGuildMeta = await postWebhook(
  checkoutEvent("evt_sandbox_3", {
    id: "cs_test_platform_1",
    metadata: { plan: "platform", guild_id: GUILD_C },
    customer_details: { email: "platform@example.com" },
    subscription: "sub_test_platform_1",
  }),
);
check("checkout with metadata.guild_id records the order", resGuildMeta.status === 200 && db.order("cs_test_platform_1")?.plan === "platform");
check(
  "metadata.guild_id does NOT auto-assign",
  db.order("cs_test_platform_1")?.guildId === null && db.guildPlan(GUILD_C).plan === "free",
);
const claimMeta = await postClaim({ session_id: "cs_test_platform_1", guild_id: GUILD_C, email: "platform@example.com" });
check("unbound order still claims", claimMeta.status === 200, `status=${claimMeta.status}`);
check("guild plan is platform after legacy claim", db.guildPlan(GUILD_C).plan === "platform");
const claimOtherAfterMeta = await postClaim({ session_id: "cs_test_platform_1", guild_id: GUILD_A, email: "platform@example.com" });
const claimOtherJson = (await claimOtherAfterMeta.json()) as { error?: { code?: string } };
check(
  "claim for a different guild than the claimed guild rejected",
  claimOtherAfterMeta.status === 409 && claimOtherJson.error?.code === "GUILD_MISMATCH",
  `status=${claimOtherAfterMeta.status}`,
);
const claimSameAfterMeta = await postClaim({ session_id: "cs_test_platform_1", guild_id: GUILD_C, email: "platform@example.com" });
check("claim for the claimed guild is idempotent", claimSameAfterMeta.status === 200, `status=${claimSameAfterMeta.status}`);

// ---------- 10-11. client_reference_id: raw guild id NOT trusted ----------
// A raw snowflake in the Payment Link URL proves nothing — anyone
// can append ?client_reference_id=<id> to a public link. Only a
// signed token binds (see §22).
const resRef = await postWebhook(
  checkoutEvent("evt_sandbox_4", {
    id: "cs_test_community_2",
    metadata: { plan: "community" },
    client_reference_id: GUILD_B,
    customer_details: { email: "ref@example.com" },
  }),
);
check(
  "checkout with raw client_reference_id records the order",
  resRef.status === 200 && db.order("cs_test_community_2")?.plan === "community",
);
check(
  "raw client_reference_id does NOT auto-assign",
  db.order("cs_test_community_2")?.guildId === null,
);
const resRefBad = await postWebhook(
  checkoutEvent("evt_sandbox_5", {
    id: "cs_test_community_3",
    metadata: { plan: "community" },
    client_reference_id: "not-a-guild",
    customer_details: { email: "refbad@example.com" },
  }),
);
check(
  "invalid client_reference_id ignored, order still recorded",
  resRefBad.status === 200 && db.order("cs_test_community_3")?.guildId === null &&
    db.order("cs_test_community_3")?.plan === "community",
);

// ---------- 12. No known plan: logged, not recorded ----------
const resNoPlan = await postWebhook(
  checkoutEvent("evt_sandbox_6", {
    id: "cs_test_noplan",
    metadata: { plan: "free" },
    customer_details: { email: "free@example.com" },
  }),
);
check("checkout with plan=free records nothing", resNoPlan.status === 200 && db.order("cs_test_noplan") === undefined);
const resUnknownPlan = await postWebhook(
  checkoutEvent("evt_sandbox_7", {
    id: "cs_test_unknownplan",
    metadata: { plan: "enterprise" },
    customer_details: { email: "ent@example.com" },
  }),
);
check("checkout with unknown plan records nothing", resUnknownPlan.status === 200 && db.order("cs_test_unknownplan") === undefined);

// ---------- 13-14. Subscription deleted drops the guild to Free ----------
const resSubDel = await postWebhook({
  id: "evt_sandbox_8",
  type: "customer.subscription.deleted",
  data: { object: { id: "sub_test_community_1" } },
});
check(
  "subscription.deleted drops the guild back to Free",
  resSubDel.status === 200 && db.guildPlan(GUILD_A).plan === "free",
);
const resSubDelUnknown = await postWebhook({
  id: "evt_sandbox_9",
  type: "customer.subscription.deleted",
  data: { object: { id: "sub_test_never_existed" } },
});
check("subscription.deleted for unknown subscription is a no-op 200", resSubDelUnknown.status === 200);

// ---------- 15-16. Signature + size gates ----------
const forgedBody = JSON.stringify(checkoutEvent("evt_sandbox_10", { id: "cs_test_forged", metadata: { plan: "community" } }));
const resForged = await postWebhook(JSON.parse(forgedBody) as Record<string, unknown>, {
  signature: sign(forgedBody).replace(/v1=[0-9a-f]+/, "v1=00"),
});
check("forged signature rejected 401", resForged.status === 401);
const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
const resStale = await postWebhook(JSON.parse(forgedBody) as Record<string, unknown>, {
  signature: sign(forgedBody, oldTs),
});
check("stale timestamp rejected 401", resStale.status === 401);
const resNoSig = await postWebhook(JSON.parse(forgedBody) as Record<string, unknown>, { signature: "" });
check("missing signature rejected 401", resNoSig.status === 401);
const bigBody = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_big", pad: "x".repeat(70_000) } } });
const resBig = await postWebhook({}, { rawBody: bigBody, signature: sign(bigBody) });
check("oversized body rejected 413", resBig.status === 413, `status=${resBig.status}`);

// ---------- 17. Fulfillment failure -> 500, release, retry succeeds ----------
db.failNextMatching = "INSERT INTO v2_stripe_orders";
const resFail = await postWebhook(
  checkoutEvent("evt_sandbox_11", {
    id: "cs_test_retry_1",
    metadata: { plan: "community" },
    customer_details: { email: "retry@example.com" },
  }),
);
const resFailJson = (await resFail.json()) as { error?: { code?: string } };
check("DB failure during fulfillment returns 500", resFail.status === 500 && resFailJson.error?.code === "FULFILLMENT_FAILED", `status=${resFail.status}`);
check("failed event released (not stuck as duplicate)", !db.stripeEvents.has("evt_sandbox_11"));
const resRetry = await postWebhook(
  checkoutEvent("evt_sandbox_11", {
    id: "cs_test_retry_1",
    metadata: { plan: "community" },
    customer_details: { email: "retry@example.com" },
  }),
);
check("Stripe retry after 500 records the order", resRetry.status === 200 && db.order("cs_test_retry_1")?.plan === "community");

// ---------- 18. 90-day dedup pruning ----------
db.seedStripeEvent("evt_old_91d", "checkout.session.completed", new Date(Date.now() - 91 * DAY_MS));
db.seedStripeEvent("evt_recent_10d", "checkout.session.completed", new Date(Date.now() - 10 * DAY_MS));
await postWebhook(
  checkoutEvent("evt_sandbox_12", {
    id: "cs_test_prune",
    metadata: { plan: "community" },
    customer_details: { email: "prune@example.com" },
  }),
);
check("dedup rows older than 90 days are pruned", !db.stripeEvents.has("evt_old_91d"));
check("dedup rows newer than 90 days are kept", db.stripeEvents.has("evt_recent_10d"));

// ---------- 19. Concurrent claims: exactly one guild wins ----------
await postWebhook(
  checkoutEvent("evt_sandbox_13", {
    id: "cs_test_race_1",
    metadata: { plan: "community" },
    customer_details: { email: "race@example.com" },
  }),
);
const [raceA, raceB] = await Promise.all([
  postClaim({ session_id: "cs_test_race_1", guild_id: GUILD_D, email: "race@example.com" }),
  postClaim({ session_id: "cs_test_race_1", guild_id: GUILD_E, email: "race@example.com" }),
]);
const raceStatuses = [raceA.status, raceB.status].sort();
check("concurrent claims: one wins, one gets 409", raceStatuses[0] === 200 && raceStatuses[1] === 409, `statuses=${raceA.status},${raceB.status}`);
const winner = raceA.status === 200 ? GUILD_D : GUILD_E;
const loser = raceA.status === 200 ? GUILD_E : GUILD_D;
check("winner guild has the plan, loser stays Free", db.guildPlan(winner).plan === "community" && db.guildPlan(loser).plan === "free");
check("order bound to the winner only", db.order("cs_test_race_1")?.guildId === winner);

// ---------- 20. Unknown event types are acknowledged ----------
const resUnknown = await postWebhook({ id: "evt_sandbox_14", type: "invoice.paid", data: { object: {} } });
check("unknown event type returns 200", resUnknown.status === 200);

// ---------- 21. Platform (subscription, no end date) ----------
await postWebhook(
  checkoutEvent("evt_sandbox_15", {
    id: "cs_test_platform_2",
    metadata: { plan: "platform" },
    customer_details: { email: "plat2@example.com" },
    subscription: "sub_test_platform_2",
  }),
);
const claimPlat = await postClaim({ session_id: "cs_test_platform_2", guild_id: "121212121212121212", email: "plat2@example.com" });
const claimPlatJson = (await claimPlat.json()) as { data?: { plan?: string; endsAt?: string | null } };
check(
  "platform claim has no end date",
  claimPlat.status === 200 && claimPlatJson.data?.plan === "platform" && claimPlatJson.data?.endsAt === null,
);

// ---------- 22. Signed token binds: payment -> auto-assign -> claim ----------
const GUILD_F = "666666666666666666";
const GUILD_G = "777777777777777777";
const tokenF = signGuildCheckoutToken(GUILD_F);
check("test token mints for the sandbox", typeof tokenF === "string");
const resSigned = await postWebhook(
  checkoutEvent("evt_sandbox_16", {
    id: "cs_test_signed_1",
    metadata: { plan: "community" },
    client_reference_id: tokenF,
    customer_details: { email: "signed@example.com" },
    subscription: "sub_test_signed_1",
  }),
);
check(
  "signed client_reference_id auto-assigns",
  resSigned.status === 200 && db.order("cs_test_signed_1")?.guildId === GUILD_F,
  `guild=${db.order("cs_test_signed_1")?.guildId}`,
);
check("guild plan is community after signed auto-assign", db.guildPlan(GUILD_F).plan === "community");
const claimSignedOther = await postClaim({ session_id: "cs_test_signed_1", guild_id: GUILD_G, email: "signed@example.com" });
const claimSignedOtherJson = (await claimSignedOther.json()) as { error?: { code?: string } };
check(
  "claim of a signed-bound order on another guild rejected",
  claimSignedOther.status === 409 && claimSignedOtherJson.error?.code === "GUILD_MISMATCH",
  `status=${claimSignedOther.status}`,
);
check("plan stays on the signed guild", db.guildPlan(GUILD_F).plan === "community" && db.guildPlan(GUILD_G).plan === "free");
const claimSignedSame = await postClaim({ session_id: "cs_test_signed_1", guild_id: GUILD_F, email: "signed@example.com" });
check("claim of a signed-bound order on the same guild is idempotent", claimSignedSame.status === 200, `status=${claimSignedSame.status}`);
const claimSignedAgain = await postClaim({ session_id: "cs_test_signed_1", guild_id: GUILD_F, email: "signed@example.com" });
check("second claim of the same session on the same guild is idempotent", claimSignedAgain.status === 200, `status=${claimSignedAgain.status}`);

// ---------- 23. Tampered / expired tokens never bind ----------
const resTampered = await postWebhook(
  checkoutEvent("evt_sandbox_17", {
    id: "cs_test_signed_tampered",
    metadata: { plan: "community" },
    client_reference_id: `${tokenF}x`,
    customer_details: { email: "tampered@example.com" },
  }),
);
check(
  "tampered token records the order but binds nothing",
  resTampered.status === 200 && db.order("cs_test_signed_tampered")?.plan === "community" &&
    db.order("cs_test_signed_tampered")?.guildId === null,
);
const expiredToken = signGuildCheckoutToken(GUILD_G, Date.now() - 3 * 60 * 60 * 1000);
const resExpired = await postWebhook(
  checkoutEvent("evt_sandbox_18", {
    id: "cs_test_signed_expired",
    metadata: { plan: "community" },
    client_reference_id: expiredToken,
    customer_details: { email: "expired@example.com" },
  }),
);
check(
  "expired token records the order but binds nothing",
  resExpired.status === 200 && db.order("cs_test_signed_expired")?.plan === "community" &&
    db.order("cs_test_signed_expired")?.guildId === null,
);
const claimExpired = await postClaim({ session_id: "cs_test_signed_expired", guild_id: GUILD_G, email: "expired@example.com" });
check("expired-token order still claims", claimExpired.status === 200, `status=${claimExpired.status}`);

// ---------- 24. Signed token + guild re-validation at webhook ----------
// Bot not in the guild (Discord 404): order recorded, nothing bound.
discordMode = "guild-404";
const resNoGuild = await postWebhook(
  checkoutEvent("evt_sandbox_19", {
    id: "cs_test_signed_noguild",
    metadata: { plan: "community" },
    client_reference_id: signGuildCheckoutToken(GUILD_G),
    customer_details: { email: "noguild@example.com" },
  }),
);
check(
  "signed token with bot-not-in-guild binds nothing",
  resNoGuild.status === 200 && db.order("cs_test_signed_noguild")?.guildId === null,
);
// Discord down: order recorded, nothing bound, no 500 (Stripe must
// not retry a payment that is already recorded).
discordMode = "throw";
const resDiscordDown = await postWebhook(
  checkoutEvent("evt_sandbox_20", {
    id: "cs_test_signed_down",
    metadata: { plan: "community" },
    client_reference_id: signGuildCheckoutToken(GUILD_G),
    customer_details: { email: "down@example.com" },
  }),
);
check(
  "signed token with Discord down binds nothing and still 200s",
  resDiscordDown.status === 200 && db.order("cs_test_signed_down")?.plan === "community" &&
    db.order("cs_test_signed_down")?.guildId === null,
);
discordMode = "ok";
const claimDown = await postClaim({ session_id: "cs_test_signed_down", guild_id: "131313131313131313", email: "down@example.com" });
check("discord-down order still claims", claimDown.status === 200, `status=${claimDown.status}`);

// ---------- 25. Admin status via the stubbed Discord API ----------
const adminStatus = await getGuildAdminStatus(GUILD_F, DISCORD_ADMIN);
check(
  "admin member (Manage Server) is admin",
  adminStatus.ok === true && adminStatus.isAdmin === true,
);
const nonAdminStatus = await getGuildAdminStatus(GUILD_F, DISCORD_MEMBER);
check(
  "plain member is not admin",
  nonAdminStatus.ok === true && nonAdminStatus.isAdmin === false,
);
const ownerStatus = await getGuildAdminStatus(GUILD_F, DISCORD_OWNER);
check(
  "guild owner counts as admin",
  ownerStatus.ok === true && ownerStatus.isAdmin === true && ownerStatus.isOwner === true,
);
const adminName = await getGuildAdminStatus(GUILD_F, DISCORD_ADMIN);
check(
  "admin check returns the guild name",
  adminName.ok === true && adminName.guildName === `Guild ${GUILD_F}`,
);
discordMode = "guild-404";
const guild404Status = await getGuildAdminStatus(GUILD_F, DISCORD_ADMIN);
check(
  "bot-not-in-guild reports guild-not-found",
  guild404Status.ok === false && guild404Status.reason === "guild-not-found",
);
check("isBotInGuild is false when the bot is not in the guild", (await isBotInGuild(GUILD_F)) === false);
discordMode = "member-404";
const member404Status = await getGuildAdminStatus(GUILD_F, DISCORD_ADMIN);
check(
  "non-member reports not-a-member",
  member404Status.ok === false && member404Status.reason === "not-a-member",
);
discordMode = "throw";
const throwStatus = await getGuildAdminStatus(GUILD_F, DISCORD_ADMIN);
check(
  "Discord down reports discord-error",
  throwStatus.ok === false && throwStatus.reason === "discord-error",
);
check("isBotInGuild is false when Discord is down", (await isBotInGuild(GUILD_F)) === false);
discordMode = "ok";
check("isBotInGuild is true when the bot is in the guild", (await isBotInGuild(GUILD_F)) === true);
const savedBotToken = process.env.DISCORD_BOT_TOKEN;
delete process.env.DISCORD_BOT_TOKEN;
const unconfiguredStatus = await getGuildAdminStatus(GUILD_F, DISCORD_ADMIN);
check(
  "no bot token reports not-configured",
  unconfiguredStatus.ok === false && unconfiguredStatus.reason === "not-configured",
);
check("isBotInGuild is false with no bot token", (await isBotInGuild(GUILD_F)) === false);
process.env.DISCORD_BOT_TOKEN = savedBotToken;

// ---------- 26. Guild-check route: anonymous paths ----------
// Signed out, the route takes the needs_link branch.
session = null;
const resNeedsLink = await postGuildCheck({ guild_id: GUILD_F, plan: "community" });
const needsLinkJson = (await resNeedsLink.json()) as { success?: boolean; data?: { status?: string; checkoutUrl?: string; guildId?: string } };
check(
  "guild-check without a session returns needs_link with the plain link",
  resNeedsLink.status === 200 && needsLinkJson.data?.status === "needs_link" &&
    needsLinkJson.data?.checkoutUrl === "https://buy.stripe.com/test_community" &&
    needsLinkJson.data?.guildId === GUILD_F,
  `status=${resNeedsLink.status} ${JSON.stringify(needsLinkJson.data)}`,
);
const resBadGuild = await postGuildCheck({ guild_id: "not-a-guild", plan: "community" });
check("guild-check with a bad guild id is 400", resBadGuild.status === 400, `status=${resBadGuild.status}`);
const resFreePlan = await postGuildCheck({ guild_id: GUILD_F, plan: "free" });
check("guild-check with the free plan is 400", resFreePlan.status === 400, `status=${resFreePlan.status}`);
const resUnknownPlanCheck = await postGuildCheck({ guild_id: GUILD_F, plan: "enterprise" });
check("guild-check with an unknown plan is 400", resUnknownPlanCheck.status === 400, `status=${resUnknownPlanCheck.status}`);
const resNoOrigin = await guildCheckPost(
  new Request("https://www.spiralid.com/api/stripe/guild-check", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": nextIp(), "x-vercel-id": "dpl_test-only" },
    body: JSON.stringify({ guild_id: GUILD_F, plan: "community" }),
  }),
);
check("guild-check without Origin is 403", resNoOrigin.status === 403, `status=${resNoOrigin.status}`);
const savedLink = process.env.STRIPE_PAYMENT_LINK_COMMUNITY;
delete process.env.STRIPE_PAYMENT_LINK_COMMUNITY;
const resNoLink = await postGuildCheck({ guild_id: GUILD_F, plan: "community" });
const resNoLinkJson = (await resNoLink.json()) as { error?: { code?: string } };
check(
  "guild-check with no Payment Link configured is 503",
  resNoLink.status === 503 && resNoLinkJson.error?.code === "CHECKOUT_UNAVAILABLE",
  `status=${resNoLink.status}`,
);
process.env.STRIPE_PAYMENT_LINK_COMMUNITY = savedLink;

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
