import { createHmac, hkdfSync } from "node:crypto";
import { isPlanId, type PlanId } from "./plans";
import { hashesEqual } from "./auth-identity";
import { discordDbHash, encryptField } from "./crypto";

/**
 * Stripe billing for Spiral ID — honest state, 2026-12-16.
 *
 * Live catalog (account Spiralid, acct_1CYoFmBDLJgwjfhR, livemode):
 * - Community: prod_VozAo9pVrR4tOs / price_1UnLC2BDLJgwjfhR2rYE7rU3 — $9/mo
 * - Growth:    prod_VspwJBIwtghEMu / price_1Ur4H7BDLJgwjfhREuFGKZd7 — $19/mo
 * - Campaign:  prod_VozAEdtcq8xouq / price_1UnLC2BDLJgwjfhRmV6DpbM5 — $29 once
 * - Platform:  prod_VozAkyuUZqgaxU / price_1UnLC2BDLJgwjfhRG6wKw3Dr — $49/mo
 * All USD. Growth got its Stripe price on 2026-12-26 (Payment Link
 * https://buy.stripe.com/5kQbJ0fGp819aHi6P0cbC03, env
 * STRIPE_PAYMENT_LINK_GROWTH) — its /pricing button now checks out
 * with Stripe like the other paid plans. Webhook endpoint we_1UnLDiBDLJgwjfhRB4ggfeAx ->
 * https://www.spiralid.com/api/stripe/webhook (checkout.session.completed,
 * customer.subscription.deleted). Its secret lives only as the Vercel env
 * STRIPE_WEBHOOK_SECRET — never in code, logs, or reports.
 *
 * Live and verified 2026-12-16: charges_enabled=true,
 * payouts_enabled=true, card/pix/boleto capabilities active,
 * requirements empty. Payment Links (below) exist and the
 * /pricing buttons use them via STRIPE_PAYMENT_LINK_<PLAN>.
 * Pix only works in BRL. These prices are USD, so USD checkout
 * shows card, not Pix. Pix needs BRL prices and an active pix
 * capability — a decision for Dev, not something to invent here.
 *
 * Fulfillment: the buyer pays a Stripe Payment Link
 * (one per plan, URL in STRIPE_PAYMENT_LINK_<PLAN>), Stripe fires
 * checkout.session.completed, the webhook records the order in
 * v2_stripe_orders, and the buyer claims it on /pricing/success with
 * the Discord server ID + the email used at checkout. The claim assigns
 * the plan in v2_guild_plans; Campaign runs CAMPAIGN_DURATION_DAYS from
 * payment. A subscription cancellation (customer.subscription.deleted)
 * drops the guild back to Free. No Stripe secret key is needed in the
 * app: Payment Links + webhook signature verification are enough.
 */

/**
 * Stripe price id per paid plan. Every paid plan has a real price
 * in Stripe now; a null would be a PLACEHOLDER, not a price, and
 * PRICE_ID_TO_PLAN below skips null entries, so a null/unknown
 * price never maps to a paid plan — planFromPriceId(null) is null.
 */
export const STRIPE_PRICE_IDS: Record<Exclude<PlanId, "free">, string | null> = {
  community: "price_1UnLC2BDLJgwjfhR2rYE7rU3",
  growth: "price_1Ur4H7BDLJgwjfhREuFGKZd7",
  campaign: "price_1UnLC2BDLJgwjfhRmV6DpbM5",
  platform: "price_1UnLC2BDLJgwjfhRG6wKw3Dr",
};

/**
 * Plan from a Checkout Session's metadata. The live Payment Links
 * carry `plan` (set in the Stripe dashboard, copied by Stripe onto
 * every Checkout Session the link creates); `spiral_plan` is
 * accepted too for sessions created with that key. "free" and
 * unknown values are never a paid plan — a checkout with no known
 * plan is logged, not guessed. "growth" resolves here when a
 * session carries it in metadata, which the Growth Payment Link
 * does. The price-id path (planFromPriceId) is the stricter guard:
 * only a real price id maps to a plan.
 */
export function planFromSessionMetadata(
  metadata: Record<string, string | undefined> | undefined | null,
): PlanId | null {
  if (!metadata) return null;
  const raw = metadata.spiral_plan ?? metadata.plan;
  if (!raw || !isPlanId(raw) || raw === "free") return null;
  return raw;
}

const GUILD_ID_PATTERN = /^\d{17,20}$/;

/**
 * Guild id bound to a Checkout Session, if any. Static Payment Link
 * metadata is the same for every buyer, so a per-guild guild_id can
 * never live there — it arrives per buyer in `client_reference_id`
 * (Payment Link URL parameter `?client_reference_id=<guild id>`,
 * which Stripe copies onto the Checkout Session and the
 * checkout.session.completed event). Metadata guild_id is still
 * honoured when present. Anything that is not a Discord snowflake
 * is ignored, never trusted.
 */
export function guildIdFromSession(session: {
  metadata?: Record<string, string | undefined>;
  client_reference_id?: string | null;
}): string | null {
  const fromMetadata = session.metadata?.guild_id;
  if (fromMetadata && GUILD_ID_PATTERN.test(fromMetadata)) return fromMetadata;
  const fromRef = session.client_reference_id;
  if (fromRef && GUILD_ID_PATTERN.test(fromRef)) return fromRef;
  return null;
}

/**
 * Signed guild-checkout token (guild_id decision, 2026-12-18).
 *
 * The buyer picks a server on /pricing and the server proves, via
 * the bot token, that the requester's linked Discord account is an
 * admin of that guild (POST /api/stripe/guild-check). The proof is
 * then carried to Stripe as `client_reference_id` — but a Payment
 * Link URL is public, and anyone can append
 * `?client_reference_id=<any guild id>` to it, so a raw guild id
 * there proves nothing about who chose it. The binding therefore
 * travels ONLY as this signed token, minted server-side after the
 * admin check: `sg1.<guildId>.<expUnix>.<hmacHex>`, HMAC-SHA256 over
 * `sg1|<guildId>|<expUnix>` with a key HKDF-derived from
 * SESSION_SECRET (purpose-separated; no new env var, no new
 * credential). The webhook verifies the token and re-validates the
 * guild before auto-assigning; anything else in
 * client_reference_id — raw snowflake, tampered token, expired
 * token — is ignored for auto-assign and the order activates
 * through the claim flow instead. The token lives 2 hours: long
 * enough to finish checkout, short enough that a captured link
 * cannot bind a payment made much later; past expiry the claim
 * flow (session_id + email) still works.
 */
export const GUILD_CHECKOUT_TOKEN_PREFIX = "sg1";
export const GUILD_CHECKOUT_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

function guildCheckoutKey(): Buffer | null {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  return Buffer.from(
    hkdfSync("sha256", secret, "spiral-id", "guild-checkout-v1", 32),
  );
}

/** Mint a signed guild token, or null when the guild id is invalid
 *  or no signing secret is configured (checkout then proceeds
 *  without a binding — the claim flow covers it). */
export function signGuildCheckoutToken(guildId: string, nowMs = Date.now()): string | null {
  if (!GUILD_ID_PATTERN.test(guildId)) return null;
  const key = guildCheckoutKey();
  if (!key) return null;
  const exp = Math.floor((nowMs + GUILD_CHECKOUT_TOKEN_TTL_MS) / 1000);
  const payload = `${GUILD_CHECKOUT_TOKEN_PREFIX}|${guildId}|${exp}`;
  const mac = createHmac("sha256", key).update(payload, "utf8").digest("hex");
  return `${GUILD_CHECKOUT_TOKEN_PREFIX}.${guildId}.${exp}.${mac}`;
}

/** Verify a signed guild token; returns the guild id, or null for
 *  any malformed, expired, tampered, or unsigned value — including
 *  a bare snowflake, which is never a token. */
export function verifyGuildCheckoutToken(
  token: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== GUILD_CHECKOUT_TOKEN_PREFIX) return null;
  const [, guildId, expRaw, mac] = parts;
  if (!guildId || !GUILD_ID_PATTERN.test(guildId)) return null;
  if (!expRaw || !/^\d+$/.test(expRaw)) return null;
  const exp = Number(expRaw);
  if (Math.floor(nowMs / 1000) > exp) return null;
  const key = guildCheckoutKey();
  if (!key) return null;
  const payload = `${GUILD_CHECKOUT_TOKEN_PREFIX}|${guildId}|${exp}`;
  const expected = createHmac("sha256", key).update(payload, "utf8").digest("hex");
  if (!hashesEqual(expected, mac ?? "")) return null;
  return guildId;
}

/**
 * Guild id bound to a Checkout Session, ONLY through a verified
 * signed token in `client_reference_id`. Raw snowflakes and static
 * link metadata are deliberately NOT trusted here — see
 * signGuildCheckoutToken above. Null means "no validated binding":
 * the order is recorded unbound and the buyer claims it.
 */
export function guildIdFromSignedReference(session: {
  client_reference_id?: string | null;
}): string | null {
  return verifyGuildCheckoutToken(session.client_reference_id);
}

/** Payment Link URL carrying the signed guild token as
 *  `client_reference_id` (the per-buyer parameter Stripe copies
 *  onto the Checkout Session). Null for an unparseable link. */
export function guildCheckoutUrl(paymentLink: string, token: string): string | null {
  try {
    const url = new URL(paymentLink);
    url.searchParams.set("client_reference_id", token);
    return url.toString();
  } catch {
    return null;
  }
}

export const PRICE_ID_TO_PLAN: Record<string, PlanId> = Object.fromEntries(
  Object.entries(STRIPE_PRICE_IDS)
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([plan, priceId]) => [priceId, plan]),
) as Record<string, PlanId>;

/** Campaign window, in days from payment, when claimed. */
export const CAMPAIGN_DURATION_DAYS = 30;

/** Payment Link URL for a paid plan, or null while checkout is unavailable. */
export function stripePaymentLink(plan: Exclude<PlanId, "free">): string | null {
  const envName = `STRIPE_PAYMENT_LINK_${plan.toUpperCase()}` as const;
  const url = process.env[envName];
  return url && url.startsWith("https://") ? url : null;
}

/** Plan from a Stripe price id, or null when the price is not one of ours. */
export function planFromPriceId(priceId: string | undefined | null): PlanId | null {
  if (!priceId) return null;
  const plan = PRICE_ID_TO_PLAN[priceId];
  return plan && isPlanId(plan) ? plan : null;
}

const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

/** Minimal DB surface the Stripe helpers need (a pg Pool satisfies it). */
export interface StripeDbLike {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
}

/**
 * Webhook event dedup (Stage 6). Stripe retries a delivery for days
 * when we answer 500, and can also deliver the same event twice.
 * Recording the event id first makes reprocessing a no-op: the
 * INSERT is the check (event_id is the primary key). Returns true
 * when this is the first sighting (caller should process), false
 * when the event was already seen. A DB error returns true — the
 * handlers below are idempotent (order upsert, plan upsert), so
 * processing without dedup is safe; blocking on a DB hiccup would
 * turn a retryable 500 into a dropped event.
 */
export async function recordStripeEvent(
  db: StripeDbLike,
  eventId: string,
  eventType: string,
): Promise<boolean> {
  try {
    const result = await db.query(
      "INSERT INTO v2_stripe_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1",
      [eventId, eventType],
    );
    return (result.rowCount ?? 0) > 0;
  } catch {
    return true;
  }
}

/**
 * Undo a dedup record when fulfillment failed. The webhook answers
 * 500 so Stripe retries; without this the retry would be skipped as
 * a duplicate and the paid order never recorded. Best-effort: a
 * failed delete only risks a duplicate-safe reprocess, never a loss.
 */
export async function releaseStripeEvent(db: StripeDbLike, eventId: string): Promise<void> {
  await db
    .query("DELETE FROM v2_stripe_events WHERE event_id = $1", [eventId])
    .catch(() => undefined);
}

export type ClaimOutcome = "claimed" | "already-claimed" | "not-found";

/**
 * Atomic plan claim (Stage 6). The old claim flow SELECTed the order,
 * checked it, then UPDATEed it — two concurrent claims for different
 * guilds could both pass the checks and last-writer-wins would steal
 * the plan. This single UPDATE is the claim: it only succeeds when
 * the order is unclaimed or already claimed to this same guild
 * (re-claim is idempotent). Callers still validate plan/email from
 * their own SELECT first; this is the concurrency guard, and a
 * "claimed" result here is what makes the following setGuildPlan
 * safe to retry by re-claiming the same guild.
 */
export async function tryClaimOrder(
  db: StripeDbLike,
  sessionId: string,
  guildId: string,
): Promise<ClaimOutcome> {
  // Audit 2026-12-26 (§2.2, §2.6 item 6): the bound guild id is
  // ciphertext at rest (encryptField) and the claim guard runs on
  // its hash — a legacy row (plaintext guild_id, NULL hash) still
  // matches the IS NULL branch and is healed by this same UPDATE.
  const guildHash = discordDbHash("guild", guildId);
  const claimed = await db.query(
    `UPDATE v2_stripe_orders SET guild_id = $1, guild_id_hash = $2, claimed_at = now()
     WHERE session_id = $3 AND (guild_id_hash IS NULL OR guild_id_hash = $2)`,
    [encryptField(guildId), guildHash, sessionId],
  );
  if ((claimed.rowCount ?? 0) > 0) return "claimed";
  const { rows } = await db.query<{ guild_id_hash: string | null }>(
    "SELECT guild_id_hash FROM v2_stripe_orders WHERE session_id = $1",
    [sessionId],
  );
  if (!rows[0]) return "not-found";
  return "already-claimed";
}

/**
 * Verify a Stripe webhook signature (Stripe-Signature header:
 * `t=<unix timestamp>,v1=<hmac hex>` over `<timestamp>.<raw body>`).
 * Returns false on any malformed, stale, or mismatched signature.
 * The raw body must be the exact bytes Stripe sent — never re-serialized.
 */
export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((part) => {
      const eq = part.indexOf("=");
      return eq === -1 ? [part, ""] : [part.slice(0, eq), part.slice(eq + 1)];
    }),
  );
  const timestamp = parts["t"];
  const signature = parts["v1"];
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (age > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return hashesEqual(expected, signature);
}
