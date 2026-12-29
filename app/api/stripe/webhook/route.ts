import { ensureSchema, getDb } from "@/lib/db";
import { decryptField, discordDbHash, discordIdHash, encryptField } from "@/lib/crypto";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_300_PER_MIN, clientKey, fail, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { logAbuse, recordAbuseStrike } from "@/lib/abuse";
import { setGuildPlan, type PlanId } from "@/lib/plans";
import {
  CAMPAIGN_DURATION_DAYS,
  guildIdFromSignedReference,
  planFromSessionMetadata,
  recordStripeEvent,
  releaseStripeEvent,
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
 * with the server ID + checkout email. A raw guild id in
 * client_reference_id or in static link metadata is NEVER trusted
 * for auto-assign — anyone can append it to a public Payment Link
 * URL, so it proves nothing about who chose it.
 * customer.subscription.deleted -> the claimed guild drops back to Free.
 * Every other event is acknowledged and ignored.
 */
interface StripeSession {
  id?: string;
  metadata?: Record<string, string | undefined>;
  client_reference_id?: string | null;
  customer_details?: { email?: string | null };
  customer_email?: string | null;
  subscription?: string | null;
}

interface StripeEvent {
  id?: string;
  type?: string;
  data?: { object?: StripeSession & { subscription?: string | null; id?: string } };
}

function campaignEndsAt(from: Date): Date {
  return new Date(from.getTime() + CAMPAIGN_DURATION_DAYS * 24 * 60 * 60 * 1000);
}

async function recordOrder(
  sessionId: string,
  plan: PlanId,
  email: string | null,
  subscriptionId: string | null,
): Promise<{ createdAt: Date; guildId: string | null }> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  // P2-5: the buyer email is stored field-encrypted (AES-256-GCM via
  // encryptField, same helper as the sign-in nonces), never in
  // plaintext. The claim route decrypts before comparing. Rows
  // written before this change stay in plaintext and keep working:
  // decryptField passes non-"enc:v1:" values through unchanged, and
  // the COALESCE below keeps the first stored value on redelivery,
  // so a legacy row is never overwritten — just never re-encrypted.
  // No migration: the column stays TEXT, the lookup is by session_id
  // (PK), and the email index is untouched (it now indexes ciphertext
  // for new rows, which no query uses — see lib/db.ts).
  const storedEmail = email ? encryptField(email) : null;
  const { rows } = await db.query<{ created_at: Date; guild_id: string | null }>(
    `INSERT INTO v2_stripe_orders (session_id, plan, customer_email, subscription_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (session_id) DO UPDATE
       SET plan = EXCLUDED.plan,
           customer_email = COALESCE(v2_stripe_orders.customer_email, EXCLUDED.customer_email),
           subscription_id = COALESCE(v2_stripe_orders.subscription_id, EXCLUDED.subscription_id)
     RETURNING created_at, guild_id`,
    [sessionId, plan, storedEmail, subscriptionId],
  );
  const row = rows[0];
  return {
    createdAt: row?.created_at ? new Date(row.created_at) : new Date(),
    // guild_id is ciphertext at rest (audit 2026-12-26 §2.6 item 6);
    // decryptField passes legacy plaintext rows through.
    guildId: row?.guild_id ? decryptField(row.guild_id) : null,
  };
}

async function handleCheckoutCompleted(session: StripeSession): Promise<void> {
  const sessionId = session.id;
  if (!sessionId) return;
  // P4 (2026-12-18): the live Payment Links carry metadata
  // `plan`, not `spiral_plan` — the old code read only spiral_plan,
  // so every real checkout was logged as "without a known paid
  // plan" and no order was ever recorded. Both keys are accepted
  // now (see planFromSessionMetadata in lib/stripe.ts). There is
  // still no price-id fallback: without a Stripe secret key the app
  // cannot fetch line items, and guessing a plan from an unknown
  // payment would be worse than logging.
  const plan = planFromSessionMetadata(session.metadata);
  if (!plan || plan === "free") {
    console.error("[stripe] checkout completed without a known paid plan", sessionId.slice(0, 12));
    return;
  }
  const email = session.customer_details?.email ?? session.customer_email ?? null;
  const subscriptionId =
    typeof session.subscription === "string" ? session.subscription : null;
  const order = await recordOrder(sessionId, plan, email, subscriptionId);
  // Guild binding, guild_id decision (2026-12-18): the binding
  // arrives ONLY as a signed token in client_reference_id, minted
  // by /api/stripe/guild-check after a server-side admin check.
  // A raw guild id there (or in static link metadata) is ignored:
  // anyone can append ?client_reference_id=<id> to a public Payment
  // Link URL, so it proves nothing about who chose the guild. The
  // token is verified by guildIdFromSignedReference (HMAC + expiry);
  // then the guild itself is re-validated — the bot must still be a
  // member of it — before anything is auto-assigned. When any of
  // that fails the order stays unbound and the buyer activates it
  // through the claim flow on /pricing/success; a paid order is
  // never lost because a guild check failed.
  const guildId = guildIdFromSignedReference(session);
  if (guildId) {
    const { isBotInGuild } = await import("@/lib/discord");
    const botThere = await isBotInGuild(guildId).catch(() => false);
    if (!botThere) {
      console.error(
        "[stripe] signed guild binding ignored — bot not in guild",
        sessionId.slice(0, 12),
        discordIdHash("guild", guildId),
      );
      return;
    }
    const endsAt = plan === "campaign" ? campaignEndsAt(order.createdAt) : null;
    await setGuildPlan(guildId, plan, endsAt);
    const db = getDb();
    if (db) {
      await db.query(
        "UPDATE v2_stripe_orders SET guild_id = $1, guild_id_hash = $2, claimed_at = now() WHERE session_id = $3",
        [encryptField(guildId), discordDbHash("guild", guildId), sessionId],
      );
    }
  }
}

async function handleSubscriptionDeleted(subscriptionId: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  await ensureSchema(db);
  const { rows } = await db.query<{ guild_id: string | null }>(
    "SELECT guild_id FROM v2_stripe_orders WHERE subscription_id = $1 AND guild_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    [subscriptionId],
  );
  const guildId = rows[0]?.guild_id ? decryptField(rows[0].guild_id) : undefined;
  if (guildId) {
    await setGuildPlan(guildId, "free", null);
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
  // 500 and can deliver the same event twice; the first sighting is
  // recorded and a repeat is acknowledged without reprocessing.
  // The record is released again below if fulfillment fails, so the
  // retry reprocesses instead of being skipped as a duplicate.
  const db = getDb();
  const eventId = typeof event.id === "string" && event.id ? event.id : null;
  let deduped = false;
  if (db && eventId) {
    await ensureSchema(db);
    if (!(await recordStripeEvent(db, eventId, event.type ?? ""))) {
      return ok({ received: true, duplicate: true });
    }
    deduped = true;
  }
  try {
    if (event.type === "checkout.session.completed" && event.data?.object) {
      await handleCheckoutCompleted(event.data.object);
    } else if (
      event.type === "customer.subscription.deleted" &&
      event.data?.object?.id
    ) {
      await handleSubscriptionDeleted(event.data.object.id);
    }
  } catch (error) {
    console.error(
      "[stripe] webhook handler failed",
      maskSensitiveInText(error instanceof Error ? error.message : String(error)),
    );
    if (db && deduped && eventId) await releaseStripeEvent(db, eventId);
    // P1-6: return 500 on fulfillment failure so Stripe RETRIES the
    // event instead of silently dropping a paid order. The order
    // upsert is idempotent (ON CONFLICT), so a retry cannot double
    // -record or double-assign. Unknown event types still return 200
    // above (they never reach this catch). Alerting beyond this log
    // is a follow-up: Stripe's dashboard shows the failed delivery
    // and retries it for days.
    return fail("Fulfillment failed — Stripe will retry this event", 500, "FULFILLMENT_FAILED");
  }
  // Stage 6 follow-up: dedup rows are only needed while Stripe may
  // still retry (days). Prune rows older than 90 days, best-effort
  // and after the response payload is decided — a prune failure must
  // never turn a successful fulfillment into a 500.
  if (db) {
    db.query("DELETE FROM v2_stripe_events WHERE received_at < now() - interval '90 days'").catch(() => undefined);
  }
  return ok({ received: true });
}
