import { ensureSchema, getDb } from "@/lib/db";
import { discordIdHash, encryptField } from "@/lib/crypto";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_300_PER_MIN, clientKey, fail, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { logAbuse, recordAbuseStrike } from "@/lib/abuse";
import {
  setStripeObjectState,
  settleStripeObject,
  withBillingLock,
  type StripeObjectState,
} from "@/lib/billing";
import type { PlanDbLike, PlanId } from "@/lib/plans";
import {
  guildIdFromSignedReference,
  planFromSessionMetadata,
  recordStripeEvent,
  tryClaimOrder,
  verifyStripeSignature,
} from "@/lib/stripe";
import { maskSensitiveInText } from "@/lib/mask";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Stripe webhook — plan fulfillment. Endpoint registered in Stripe as
 * we_1UnLDiBDLJgwjfhRB4ggfeAx (checkout.session.completed,
 * customer.subscription.deleted). Auth is the Stripe signature, not
 * Origin/CSRF: Stripe posts cross-origin with Stripe-Signature.
 * No Stripe secret key is used anywhere in the app.
 *
 * checkout.session.completed -> record the order in v2_stripe_orders
 * (plan from the Payment Link metadata key `plan` — `spiral_plan`
 * is accepted too; there is no price-id fallback). If the session
 * carries a guild binding as a VERIFIED SIGNED TOKEN in
 * `client_reference_id` (minted by POST /api/stripe/guild-check
 * after a server-side admin check), the guild is re-validated here
 * (the bot must still be a member of it) and the plan is assigned
 * immediately; otherwise the buyer claims it on /pricing/success
 * as an admin of the server. A raw guild id in
 * client_reference_id or in static link metadata is NEVER trusted
 * for auto-assign — anyone can append it to a public Payment Link
 * URL, so it proves nothing about who chose it.
 *
 * What ends, pauses or restores a plan (rules in lib/billing.ts):
 * - customer.subscription.deleted: ends it.
 * - customer.subscription.updated: unpaid / canceled /
 *   incomplete_expired / paused pause it, active / trialing restore
 *   it. past_due keeps it, because Stripe is still retrying the
 *   renewal; invoice.payment_failed is ignored for the same reason.
 * - charge.refunded (full refunds only), charge.dispute.created and
 *   charge.dispute.closed: end, pause or restore a one-time order.
 *   These events name a payment, not a subscription, so for monthly
 *   plans the subscription's own status is what counts.
 * - checkout.session.async_payment_succeeded / _failed: settle a
 *   checkout that completed before the money arrived.
 * Every other event is acknowledged and ignored.
 */
type StripeRef = string | { id?: string } | null | undefined;

interface StripeObject {
  id?: string;
  status?: string;
  metadata?: Record<string, string | undefined>;
  client_reference_id?: string | null;
  customer_details?: { email?: string | null };
  customer_email?: string | null;
  subscription?: StripeRef;
  payment_intent?: StripeRef;
  payment_status?: string;
  refunded?: boolean;
}

interface StripeEvent {
  id?: string;
  type?: string;
  /** Unix seconds. */
  created?: number;
  data?: { object?: StripeObject };
}

function refId(ref: StripeRef): string | null {
  return (typeof ref === "string" ? ref : ref?.id) || null;
}

/** Stores the order, first value wins on redelivery. The buyer email is
 *  field-encrypted; the claim route decrypts it before comparing. */
async function recordOrder(
  db: PlanDbLike,
  sessionId: string,
  plan: PlanId,
  session: StripeObject,
): Promise<void> {
  const email = session.customer_details?.email ?? session.customer_email ?? null;
  await db.query(
    `INSERT INTO v2_stripe_orders (session_id, plan, customer_email, subscription_id, payment_intent_id, payment_status)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (session_id) DO UPDATE
       SET plan = EXCLUDED.plan,
           customer_email = COALESCE(v2_stripe_orders.customer_email, EXCLUDED.customer_email),
           subscription_id = COALESCE(v2_stripe_orders.subscription_id, EXCLUDED.subscription_id),
           payment_intent_id = COALESCE(v2_stripe_orders.payment_intent_id, EXCLUDED.payment_intent_id),
           payment_status = EXCLUDED.payment_status`,
    [
      sessionId,
      plan,
      email ? encryptField(email) : null,
      refId(session.subscription),
      refId(session.payment_intent),
      session.payment_status ?? "paid",
    ],
  );
}

/** The server this checkout was made for, when it carries a valid
 *  signed token and the bot is still in that server. Otherwise the
 *  order stays unbound and the buyer activates it by claiming it. */
async function checkoutGuildId(sessionId: string, session: StripeObject): Promise<string | null> {
  const guildId = guildIdFromSignedReference(session);
  if (!guildId) return null;
  const { isBotInGuild } = await import("@/lib/discord");
  if (await isBotInGuild(guildId).catch(() => false)) return guildId;
  console.error(
    "[stripe] signed guild binding ignored — bot not in guild",
    sessionId.slice(0, 12),
    discordIdHash("guild", guildId),
  );
  return null;
}

/** The database changes of one event. They run in a single transaction
 *  together with the event's dedup record. */
type EventChanges = (client: PlanDbLike) => Promise<void>;

async function checkoutChanges(
  session: StripeObject,
  payment: { state: StripeObjectState; reason: string },
  eventAt: Date,
): Promise<EventChanges | null> {
  const sessionId = session.id;
  if (!sessionId) return null;
  const plan = planFromSessionMetadata(session.metadata);
  if (!plan || plan === "free") {
    // No price-id fallback: without a Stripe secret key the app cannot
    // fetch line items, and guessing a plan would be worse than logging.
    console.error("[stripe] checkout completed without a known paid plan", sessionId.slice(0, 12));
    return null;
  }
  // Asks Discord, so it happens before the transaction.
  const guildId = await checkoutGuildId(sessionId, session);
  return async (client) => {
    await recordOrder(client, sessionId, plan, session);
    await setStripeObjectState(client, sessionId, payment.state, payment.reason, eventAt);
    if (guildId) await tryClaimOrder(client, sessionId, guildId);
    await settleStripeObject(client, sessionId);
  };
}

function objectStateChanges(
  objectId: string | null,
  state: StripeObjectState,
  reason: string,
  eventAt: Date,
): EventChanges | null {
  if (!objectId) return null;
  return async (client) => {
    await setStripeObjectState(client, objectId, state, reason, eventAt);
    const matched = await settleStripeObject(client, objectId);
    if (matched === 0 && state !== "active") {
      console.error(`[stripe] ${reason}: no order for this payment — review it in the Stripe dashboard`, objectId.slice(0, 12));
    }
  };
}

const SUBSCRIPTION_ON_HOLD = new Set(["unpaid", "canceled", "incomplete_expired", "paused"]);
const SUBSCRIPTION_ACTIVE = new Set(["active", "trialing"]);

/** What an event changes, or null when there is nothing to do. */
async function eventChanges(event: StripeEvent): Promise<EventChanges | null> {
  const object = event.data?.object;
  if (!object) return null;
  const eventAt = typeof event.created === "number" ? new Date(event.created * 1000) : new Date();
  switch (event.type) {
    case "checkout.session.completed":
      return checkoutChanges(
        object,
        object.payment_status === "unpaid"
          ? { state: "hold", reason: "payment-pending" }
          : { state: "active", reason: "paid" },
        eventAt,
      );
    case "checkout.session.async_payment_succeeded":
      return checkoutChanges(object, { state: "active", reason: "paid" }, eventAt);
    case "checkout.session.async_payment_failed":
      return checkoutChanges(object, { state: "ended", reason: "payment-failed" }, eventAt);
    case "customer.subscription.deleted":
      return objectStateChanges(object.id ?? null, "ended", "subscription-ended", eventAt);
    case "customer.subscription.updated":
      if (SUBSCRIPTION_ON_HOLD.has(object.status ?? "")) {
        return objectStateChanges(object.id ?? null, "hold", `subscription-${object.status}`, eventAt);
      }
      if (SUBSCRIPTION_ACTIVE.has(object.status ?? "")) {
        return objectStateChanges(object.id ?? null, "active", "subscription-active", eventAt);
      }
      return null;
    case "charge.refunded":
      if (!object.refunded) return null;
      return objectStateChanges(refId(object.payment_intent), "ended", "refunded", eventAt);
    case "charge.dispute.created":
      // warning_* is a bank inquiry; no money has been taken back.
      if (object.status?.startsWith("warning_")) return null;
      return objectStateChanges(refId(object.payment_intent), "hold", "disputed", eventAt);
    case "charge.dispute.closed":
      return object.status === "lost"
        ? objectStateChanges(refId(object.payment_intent), "ended", "dispute-lost", eventAt)
        : objectStateChanges(refId(object.payment_intent), "active", "dispute-closed", eventAt);
    default:
      return null;
  }
}

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[stripe] webhook secret not configured");
    return fail("Webhook not configured", 500, "WEBHOOK_NOT_CONFIGURED");
  }
  // Stage 6: reject an oversized body from the header alone, before
  // buffering it — request.text() would otherwise hold the whole
  // payload in memory first.
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return fail("Payload too large", 413, "PAYLOAD_TOO_LARGE");
  }
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return fail("Payload too large", 413, "PAYLOAD_TOO_LARGE");
  }
  // Stage 2: generous per-IP bound before signature verification —
  // Stripe retries on 429, and real Stripe traffic is a handful of
  // events per minute; a junk flood gets 429s instead of HMAC work.
  const ipRate = await rateLimitInfo(clientKey(request, "stripe-webhook"), RATE_LIMIT_300_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const signature = request.headers.get("stripe-signature");
  if (!verifyStripeSignature(rawBody, signature, secret)) {
    // Stage 2: repeated bad signatures from one IP escalate 401 -> 429.
    if (await recordAbuseStrike(request, "stripe-webhook")) {
      logAbuse("stripe-webhook", request, "repeated invalid webhook signatures");
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    return fail("Invalid signature", 401, "INVALID_SIGNATURE");
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody) as StripeEvent;
  } catch {
    return fail("Invalid JSON", 400, "INVALID_JSON");
  }
  // Stage 6: event-id dedup. Stripe retries a delivery for days on
  // 500 and can deliver the same event twice. The event id is recorded
  // in the transaction that applies the event, so a finished event is
  // acknowledged without reprocessing and an unfinished one leaves no
  // record behind: the retry processes it.
  const db = getDb();
  const eventId = typeof event.id === "string" && event.id ? event.id : null;
  let duplicate = false;
  try {
    const apply = await eventChanges(event);
    if (apply) {
      if (!db) throw new Error("Database not configured");
      await ensureSchema(db);
      duplicate = await withBillingLock(db, async (client) => {
        if (eventId && !(await recordStripeEvent(client, eventId, event.type ?? ""))) return true;
        await apply(client);
        return false;
      });
    }
  } catch (error) {
    console.error(
      "[stripe] webhook handler failed",
      maskSensitiveInText(error instanceof Error ? error.message : String(error)),
    );
    // P1-6: return 500 on fulfillment failure so Stripe RETRIES the
    // event instead of silently dropping a paid order. Nothing was
    // stored, so the retry starts from scratch. Unknown event types
    // still return 200 (they never reach this catch). Alerting beyond
    // this log is a follow-up: Stripe's dashboard shows the failed
    // delivery and retries it for days.
    return fail("Fulfillment failed — Stripe will retry this event", 500, "FULFILLMENT_FAILED");
  }
  if (duplicate) return ok({ received: true, duplicate: true });
  // Stage 6 follow-up: dedup rows are only needed while Stripe may
  // still retry (days). Prune rows older than 90 days, best-effort
  // and after the response payload is decided — a prune failure must
  // never turn a successful fulfillment into a 500.
  if (db) {
    db.query("DELETE FROM v2_stripe_events WHERE received_at < now() - interval '90 days'").catch(() => undefined);
  }
  return ok({ received: true });
}
