/**
 * Local tests for the Stripe integration — no Stripe account, no
 * network, no secrets. Verifies webhook signature checks and the
 * price-id -> plan map exactly the way Stripe signs payloads.
 *
 * Run: bun scripts/test-stripe.ts
 */
import { createHmac } from "node:crypto";
import {
  CAMPAIGN_DURATION_DAYS,
  GUILD_CHECKOUT_TOKEN_TTL_MS,
  guildCheckoutUrl,
  guildIdFromSession,
  guildIdFromSignedReference,
  planFromPriceId,
  planFromSessionMetadata,
  recordStripeEvent,
  releaseStripeEvent,
  signGuildCheckoutToken,
  STRIPE_PRICE_IDS,
  tryClaimOrder,
  verifyGuildCheckoutToken,
  verifyStripeSignature,
} from "../lib/stripe";
import { hasAdminPermissions } from "../lib/discord";
import { decryptField, discordDbHash } from "../lib/crypto";

// Server IDs are encrypted at rest, so claiming an order needs a key.
process.env.SESSION_SECRET = "test_guild_checkout_secret_only";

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

const secret = "whsec_test_secret";
const body = JSON.stringify({ type: "checkout.session.completed", id: "evt_test" });
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = createHmac("sha256", secret)
  .update(`${timestamp}.${body}`, "utf8")
  .digest("hex");
const header = `t=${timestamp},v1=${signature}`;

check("valid signature accepted", verifyStripeSignature(body, header, secret));
check(
  "tampered body rejected",
  !verifyStripeSignature(body + " ", header, secret),
);
check(
  "wrong secret rejected",
  !verifyStripeSignature(body, header, "whsec_other_secret"),
);
check(
  "missing header rejected",
  !verifyStripeSignature(body, null, secret),
);
check(
  "missing secret rejected",
  !verifyStripeSignature(body, header, ""),
);
const oldTimestamp = String(Math.floor(Date.now() / 1000) - 3600);
const oldSignature = createHmac("sha256", secret)
  .update(`${oldTimestamp}.${body}`, "utf8")
  .digest("hex");
check(
  "stale timestamp rejected",
  !verifyStripeSignature(body, `t=${oldTimestamp},v1=${oldSignature}`, secret),
);
check(
  "malformed header rejected",
  !verifyStripeSignature(body, "not-a-signature", secret),
);

check(
  "community price maps to community",
  planFromPriceId(STRIPE_PRICE_IDS.community) === "community",
);
check(
  "campaign price maps to campaign",
  planFromPriceId(STRIPE_PRICE_IDS.campaign) === "campaign",
);
check(
  "platform price maps to platform",
  planFromPriceId(STRIPE_PRICE_IDS.platform) === "platform",
);
check("unknown price maps to null", planFromPriceId("price_unknown") === null);
check("empty price maps to null", planFromPriceId(null) === null);
check("campaign lasts 30 days", CAMPAIGN_DURATION_DAYS === 30);

// P4 (2026-12-18): the live Payment Links carry metadata `plan`,
// not `spiral_plan` — the webhook used to read only spiral_plan, so
// no real checkout could ever record an order. Both keys work now.
check(
  "session metadata plan=community resolves",
  planFromSessionMetadata({ plan: "community" }) === "community",
);
check(
  "session metadata spiral_plan=campaign resolves",
  planFromSessionMetadata({ spiral_plan: "campaign" }) === "campaign",
);
check(
  "spiral_plan wins when both keys are present",
  planFromSessionMetadata({ spiral_plan: "platform", plan: "community" }) === "platform",
);
check(
  "session metadata plan=free is not a paid plan",
  planFromSessionMetadata({ plan: "free" }) === null,
);
check(
  "session metadata unknown plan is not a paid plan",
  planFromSessionMetadata({ plan: "enterprise" }) === null,
);
check("session metadata missing is null", planFromSessionMetadata(null) === null);
check("session metadata empty is null", planFromSessionMetadata({}) === null);

// guild_id binding: static link metadata is the same for every
// buyer, so the per-buyer value arrives in client_reference_id
// (Payment Link URL parameter); metadata guild_id still honoured.
check(
  "metadata guild_id binds",
  guildIdFromSession({ metadata: { guild_id: "1582737720625860640" } }) === "1582737720625860640",
);
check(
  "client_reference_id guild binds",
  guildIdFromSession({ client_reference_id: "1582737720625860640" }) === "1582737720625860640",
);
check(
  "metadata guild_id wins over client_reference_id",
  guildIdFromSession({
    metadata: { guild_id: "111111111111111111" },
    client_reference_id: "222222222222222222",
  }) === "111111111111111111",
);
check(
  "invalid metadata guild_id falls through to client_reference_id",
  guildIdFromSession({ metadata: { guild_id: "nope" }, client_reference_id: "222222222222222222" }) ===
    "222222222222222222",
);
check(
  "non-snowflake client_reference_id ignored",
  guildIdFromSession({ client_reference_id: "not-a-guild" }) === null,
);
check(
  "short guild id ignored",
  guildIdFromSession({ client_reference_id: "123" }) === null,
);
check("no guild binding is null", guildIdFromSession({}) === null);

// Stage 6 — webhook dedup + atomic claim, against a fake DB that
// emulates the exact SQL guards (INSERT ... ON CONFLICT DO NOTHING
// for events; the guarded UPDATE for claims). No Stripe account, no
// network, no real DB.
class FakeStripeDb {
  events = new Set<string>();
  orders = new Map<string, string | null>(); // session_id -> guild_id (null = unclaimed)
  failNext = false;
  queries: string[] = [];
  async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> {
    this.queries.push(sql);
    if (this.failNext) {
      this.failNext = false;
      throw new Error("fake db down");
    }
    if (sql.includes("INTO v2_stripe_events")) {
      const id = String(params?.[0]);
      if (this.events.has(id)) return { rows: [], rowCount: 0 };
      this.events.add(id);
      return { rows: [{ "?column?": 1 } as T], rowCount: 1 };
    }
    if (sql.includes("DELETE FROM v2_stripe_events")) {
      this.events.delete(String(params?.[0]));
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("UPDATE v2_stripe_orders SET guild_id")) {
      // tryClaimOrder (audit 2026-12-26 §2.6 item 6): params are now
      // [guildCipher, guildHash, sessionId]; the fake stores the raw
      // guild id, like a legacy plaintext row.
      const [guildCipher, guildHash, sessionId] = params as [string, string, string];
      if (!this.orders.has(sessionId)) return { rows: [], rowCount: 0 };
      const current = this.orders.get(sessionId);
      if (current !== null && current !== undefined && discordDbHash("guild", current) !== guildHash) {
        return { rows: [], rowCount: 0 };
      }
      this.orders.set(sessionId, decryptField(guildCipher));
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SELECT guild_id_hash FROM v2_stripe_orders")) {
      const sessionId = String(params?.[0]);
      if (!this.orders.has(sessionId)) return { rows: [], rowCount: 0 };
      const current = this.orders.get(sessionId);
      return {
        rows: [{ guild_id_hash: current ? discordDbHash("guild", current) : null } as T],
        rowCount: 1,
      };
    }
    if (sql.includes("SELECT guild_id FROM v2_stripe_orders")) {
      const sessionId = String(params?.[0]);
      if (!this.orders.has(sessionId)) return { rows: [], rowCount: 0 };
      return { rows: [{ guild_id: this.orders.get(sessionId) } as T], rowCount: 1 };
    }
    throw new Error(`fake db: unhandled SQL: ${sql.slice(0, 60)}`);
  }
}

const fakeDb = new FakeStripeDb();
check(
  "first sighting of an event is processed",
  (await recordStripeEvent(fakeDb, "evt_1", "checkout.session.completed")) === true,
);
check(
  "repeat delivery of the same event is a duplicate",
  (await recordStripeEvent(fakeDb, "evt_1", "checkout.session.completed")) === false,
);
check(
  "a different event id is processed",
  (await recordStripeEvent(fakeDb, "evt_2", "checkout.session.completed")) === true,
);
check(
  "dedup insert uses ON CONFLICT DO NOTHING",
  fakeDb.queries.some((q) => q.includes("ON CONFLICT DO NOTHING")),
);
await releaseStripeEvent(fakeDb, "evt_1");
check(
  "released event processes again (fulfillment retry path)",
  (await recordStripeEvent(fakeDb, "evt_1", "checkout.session.completed")) === true,
);
const downDb = new FakeStripeDb();
downDb.failNext = true;
check(
  "DB error during dedup does not block processing (handlers are idempotent)",
  (await recordStripeEvent(downDb, "evt_9", "checkout.session.completed")) === true,
);

fakeDb.orders.set("cs_live_aaa", null);
fakeDb.orders.set("cs_live_bbb", "111111111111111111");
check(
  "unclaimed order claims to a guild",
  (await tryClaimOrder(fakeDb, "cs_live_aaa", "222222222222222222")) === "claimed",
);
check(
  "re-claim to the same guild is idempotent",
  (await tryClaimOrder(fakeDb, "cs_live_aaa", "222222222222222222")) === "claimed",
);
check(
  "claim to a different guild is already-claimed, not a steal",
  (await tryClaimOrder(fakeDb, "cs_live_aaa", "333333333333333333")) === "already-claimed",
);
check(
  "order claimed to another guild stays put",
  (await tryClaimOrder(fakeDb, "cs_live_bbb", "222222222222222222")) === "already-claimed" &&
    fakeDb.orders.get("cs_live_bbb") === "111111111111111111",
);
check(
  "unknown session is not-found",
  (await tryClaimOrder(fakeDb, "cs_live_missing", "222222222222222222")) === "not-found",
);
check(
  // Audit 2026-12-26 (§2.6 item 6): the claim guard now runs on the
  // guild hash (the id column holds ciphertext), so a legacy row
  // (NULL hash) still matches and a bound row still refuses others.
  "claim UPDATE is guarded by (guild_id_hash IS NULL OR guild_id_hash = $2)",
  fakeDb.queries.some((q) => q.includes("guild_id_hash IS NULL OR guild_id_hash = $2")),
);

// ---------- Signed guild-checkout token (guild_id decision, 2026-12-18) ----------
// The token is the ONLY guild binding the webhook trusts: a raw guild
// id in a public Payment Link URL proves nothing about who chose it.
process.env.SESSION_SECRET = "test_guild_checkout_secret_only";
const GUILD_TOKEN_A = "1582737720625860640";
const GUILD_TOKEN_B = "222222222222222222";
const tokenA = signGuildCheckoutToken(GUILD_TOKEN_A);
check("signed guild token mints", typeof tokenA === "string" && tokenA.startsWith("sg1."));
check(
  "signed guild token verifies to the guild",
  tokenA !== null && verifyGuildCheckoutToken(tokenA) === GUILD_TOKEN_A,
);
check(
  "token carries a 2h expiry",
  GUILD_CHECKOUT_TOKEN_TTL_MS === 2 * 60 * 60 * 1000,
);
const tokenParts = (tokenA ?? "").split(".");
check(
  "token expiry is ~2h out",
  tokenParts.length === 4 &&
    Math.abs(Number(tokenParts[2]) - Math.floor(Date.now() / 1000) - 2 * 60 * 60) < 5,
);
check(
  "tampered guild id in token rejected",
  tokenA !== null &&
    verifyGuildCheckoutToken(tokenA.replace(GUILD_TOKEN_A, GUILD_TOKEN_B)) === null,
);
check(
  "tampered mac in token rejected",
  tokenA !== null &&
    verifyGuildCheckoutToken(`${tokenParts.slice(0, 3).join(".")}.00`) === null,
);
check(
  "expired token rejected",
  tokenA !== null &&
    verifyGuildCheckoutToken(tokenA, Date.now() + GUILD_CHECKOUT_TOKEN_TTL_MS + 1000) === null,
);
check(
  "token minted for another secret rejected",
  (() => {
    process.env.SESSION_SECRET = "a_different_test_secret";
    const rejected = tokenA !== null && verifyGuildCheckoutToken(tokenA) === null;
    process.env.SESSION_SECRET = "test_guild_checkout_secret_only";
    return rejected;
  })(),
);
check(
  "token verifies again after the secret is restored",
  tokenA !== null && verifyGuildCheckoutToken(tokenA) === GUILD_TOKEN_A,
);
check("raw snowflake is not a token", verifyGuildCheckoutToken(GUILD_TOKEN_A) === null);
check("empty token rejected", verifyGuildCheckoutToken("") === null);
check("null token rejected", verifyGuildCheckoutToken(null) === null);
check("wrong-prefix token rejected", verifyGuildCheckoutToken(`xx.${GUILD_TOKEN_A}.9999999999.00`) === null);
check("short token rejected", verifyGuildCheckoutToken("sg1.123.456") === null);
check("non-snowflake guild in token rejected", signGuildCheckoutToken("not-a-guild") === null);
check(
  "no signing secret mints nothing and verifies nothing",
  (() => {
    delete process.env.SESSION_SECRET;
    const minted = signGuildCheckoutToken(GUILD_TOKEN_A);
    const verified = tokenA !== null && verifyGuildCheckoutToken(tokenA) === null;
    process.env.SESSION_SECRET = "test_guild_checkout_secret_only";
    return minted === null && verified;
  })(),
);
check(
  "signed reference resolves the guild",
  tokenA !== null &&
    guildIdFromSignedReference({ client_reference_id: tokenA }) === GUILD_TOKEN_A,
);
check(
  "signed reference ignores a raw snowflake",
  guildIdFromSignedReference({ client_reference_id: GUILD_TOKEN_A }) === null,
);
check(
  "signed reference ignores a tampered token",
  tokenA !== null &&
    guildIdFromSignedReference({ client_reference_id: `${tokenA}x` }) === null,
);
check(
  "signed reference with no reference is null",
  guildIdFromSignedReference({}) === null,
);
const PAYMENT_LINK = "https://buy.stripe.com/test_community";
const checkoutUrl = tokenA !== null ? guildCheckoutUrl(PAYMENT_LINK, tokenA) : null;
check(
  "guild checkout URL carries the token as client_reference_id",
  checkoutUrl !== null &&
    new URL(checkoutUrl).searchParams.get("client_reference_id") === tokenA,
);
check(
  "guild checkout URL preserves existing query params",
  (() => {
    const withParam = tokenA !== null ? guildCheckoutUrl(`${PAYMENT_LINK}?prefilled_email=a%40b.c`, tokenA) : null;
    if (!withParam) return false;
    const url = new URL(withParam);
    return url.searchParams.get("prefilled_email") === "a@b.c" && url.searchParams.get("client_reference_id") === tokenA;
  })(),
);
check("guild checkout URL rejects a garbage link", guildCheckoutUrl("not a url", "sg1.x") === null);

// ---------- Admin permission bits (same rule as /setup + /stats) ----------
check("ADMINISTRATOR bit is admin", hasAdminPermissions("8") === true);
check("MANAGE_GUILD bit is admin", hasAdminPermissions("32") === true);
check("ADMINISTRATOR + MANAGE_GUILD is admin", hasAdminPermissions("40") === true);
check("no permissions is not admin", hasAdminPermissions("0") === false);
check("unrelated permission is not admin", hasAdminPermissions("1") === false);
check("MANAGE_ROLES alone is not admin", hasAdminPermissions("268435456") === false);
check("missing permissions is not admin", hasAdminPermissions(null) === false);
check("garbage permissions is not admin", hasAdminPermissions("nope") === false);
check(
  "large bitfield with MANAGE_GUILD is admin",
  hasAdminPermissions("1099511627775") === true,
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
