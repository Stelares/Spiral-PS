import type { Pool, PoolClient } from "pg";
import { decryptField, discordDbHash } from "./crypto";
import { isPlanId, planIsActive, writeGuildPlan, type PlanDbLike, type PlanId } from "./plans";
import { CAMPAIGN_DURATION_DAYS, tryClaimOrder } from "./stripe";

/**
 * Which paid order gives a server its plan.
 *
 * Two rules hold everywhere (webhook and claim):
 * - An order counts only while Stripe says it does. Each webhook event
 *   updates the state of a checkout session, subscription or payment
 *   intent in v2_stripe_object_states; an order is usable when none of
 *   its objects is on hold or ended.
 * - An order never lowers or replaces an active plan. It is applied
 *   only when it is better than what the server has. When it ends, only
 *   a plan that came from it ends, and the best order still being paid
 *   for takes over.
 *
 * Every write runs inside withBillingLock, so a claim and a webhook
 * event about the same order cannot interleave. Discord checks happen
 * before the lock is taken.
 */

/** hold: may recover (renewal unpaid, open dispute, payment pending).
 *  ended: final, no later event undoes it. */
export type StripeObjectState = "active" | "hold" | "ended";

export interface StripeOrder {
  sessionId: string;
  plan: PlanId;
  customerEmail: string | null;
  subscriptionId: string | null;
  paymentIntentId: string | null;
  /** Null for orders recorded before payment status was stored. */
  paymentStatus: string | null;
  guildId: string | null;
  claimedAt: Date | null;
  createdAt: Date;
}

interface StoredPlan {
  plan: PlanId;
  endsAt: Date | null;
  source: string | null;
  updatedAt: Date;
}

const ORDER_COLUMNS =
  "session_id, plan, customer_email, subscription_id, payment_intent_id, payment_status, guild_id, claimed_at, created_at";

interface OrderRow {
  session_id: string;
  plan: string;
  customer_email: string | null;
  subscription_id: string | null;
  payment_intent_id: string | null;
  payment_status: string | null;
  guild_id: string | null;
  claimed_at: Date | null;
  created_at: Date;
}

function toOrder(row: OrderRow): StripeOrder | null {
  if (!isPlanId(row.plan) || row.plan === "free") return null;
  return {
    sessionId: row.session_id,
    plan: row.plan,
    customerEmail: row.customer_email,
    subscriptionId: row.subscription_id,
    paymentIntentId: row.payment_intent_id,
    paymentStatus: row.payment_status,
    guildId: row.guild_id ? decryptField(row.guild_id) : null,
    claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
    createdAt: new Date(row.created_at),
  };
}

export async function withBillingLock<T>(db: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["stripe-billing"]);
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => null);
    throw error;
  } finally {
    client.release();
  }
}

export async function getStripeOrder(db: PlanDbLike, sessionId: string): Promise<StripeOrder | null> {
  const { rows } = await db.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM v2_stripe_orders WHERE session_id = $1`,
    [sessionId],
  );
  return rows[0] ? toOrder(rows[0]) : null;
}

/**
 * Records what an event says about a Stripe object. `eventAt` is the
 * event's own creation time: Stripe does not deliver in order, so an
 * older event never overwrites a newer one, and "ended" is final.
 */
export async function setStripeObjectState(
  db: PlanDbLike,
  objectId: string,
  state: StripeObjectState,
  reason: string,
  eventAt: Date,
): Promise<void> {
  await db.query(
    `INSERT INTO v2_stripe_object_states (object_id, state, reason, event_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (object_id) DO UPDATE
       SET state = EXCLUDED.state, reason = EXCLUDED.reason, event_at = EXCLUDED.event_at, updated_at = now()
       WHERE v2_stripe_object_states.state <> 'ended'
         AND (EXCLUDED.state = 'ended' OR v2_stripe_object_states.event_at <= EXCLUDED.event_at)`,
    [objectId, state, reason, eventAt],
  );
}

async function orderState(db: PlanDbLike, order: StripeOrder): Promise<StripeObjectState> {
  const ids = [order.sessionId, order.subscriptionId, order.paymentIntentId].filter(
    (id): id is string => id !== null,
  );
  const { rows } = await db.query<{ state: string }>(
    "SELECT state FROM v2_stripe_object_states WHERE object_id = ANY($1::text[])",
    [ids],
  );
  if (rows.some((row) => row.state === "ended")) return "ended";
  if (rows.some((row) => row.state === "hold")) return "hold";
  return "active";
}

async function readStoredPlan(db: PlanDbLike, guildId: string): Promise<StoredPlan | null> {
  const { rows } = await db.query<{
    plan: string;
    ends_at: Date | null;
    order_session_id: string | null;
    updated_at: Date;
  }>(
    `SELECT plan, ends_at, order_session_id, updated_at FROM v2_guild_plans
     WHERE guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL) FOR UPDATE`,
    [discordDbHash("guild", guildId), guildId],
  );
  const row = rows[0];
  if (!row || !isPlanId(row.plan)) return null;
  return {
    plan: row.plan,
    endsAt: row.ends_at ? new Date(row.ends_at) : null,
    source: row.order_session_id,
    updatedAt: new Date(row.updated_at),
  };
}

/** Campaign runs CAMPAIGN_DURATION_DAYS from the payment; the monthly
 *  plans have no end date. */
export function orderEndsAt(order: Pick<StripeOrder, "plan" | "createdAt">): Date | null {
  if (order.plan !== "campaign") return null;
  return new Date(order.createdAt.getTime() + CAMPAIGN_DURATION_DAYS * 24 * 60 * 60 * 1000);
}

/** Community sits above Campaign: same features, but without an end date. */
const PLAN_RANK: Record<PlanId, number> = { free: 0, campaign: 1, community: 2, growth: 3, platform: 4 };

/** Pure: does this order improve on the server's current plan? */
export function orderImprovesPlan(
  current: { plan: PlanId; endsAt: Date | null } | null,
  order: Pick<StripeOrder, "plan" | "createdAt">,
): boolean {
  if (!current || current.plan === "free" || !planIsActive(current.plan, current.endsAt)) return true;
  if (PLAN_RANK[order.plan] !== PLAN_RANK[current.plan]) {
    return PLAN_RANK[order.plan] > PLAN_RANK[current.plan];
  }
  const endsAt = orderEndsAt(order);
  return endsAt !== null && current.endsAt !== null && endsAt.getTime() > current.endsAt.getTime();
}

async function applyOrder(client: PlanDbLike, order: StripeOrder, guildId: string): Promise<void> {
  const current = await readStoredPlan(client, guildId);
  if (!planIsActive(order.plan, orderEndsAt(order)) || !orderImprovesPlan(current, order)) return;
  await writeGuildPlan(client, guildId, order.plan, orderEndsAt(order), order.sessionId);
}

/** The order no longer counts: end the plan it gave, if it is the
 *  current one, and fall back to the best other order of the server. */
async function withdrawOrder(client: PlanDbLike, order: StripeOrder, guildId: string): Promise<void> {
  const current = await readStoredPlan(client, guildId);
  if (!current || current.plan === "free") return;
  const cameFromOrder =
    current.source === order.sessionId || (current.source === null && current.plan === order.plan);
  if (!cameFromOrder) return;
  const { rows } = await client.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM v2_stripe_orders
     WHERE (guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)) AND payment_status IS NOT NULL`,
    [discordDbHash("guild", guildId), guildId],
  );
  let best: StripeOrder | null = null;
  for (const row of rows) {
    const candidate = toOrder(row);
    if (!candidate || candidate.sessionId === order.sessionId) continue;
    if (!planIsActive(candidate.plan, orderEndsAt(candidate))) continue;
    if ((await orderState(client, candidate)) !== "active") continue;
    if (orderImprovesPlan(best && { plan: best.plan, endsAt: orderEndsAt(best) }, candidate)) best = candidate;
  }
  await writeGuildPlan(
    client,
    guildId,
    best?.plan ?? "free",
    best ? orderEndsAt(best) : null,
    best?.sessionId ?? order.sessionId,
  );
}

/**
 * Brings every server up to date with the orders that reference a
 * checkout session, subscription or payment intent. Returns how many
 * orders matched, so the caller can log an event it could not place.
 */
export async function settleStripeObject(client: PlanDbLike, objectId: string): Promise<number> {
  const { rows } = await client.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM v2_stripe_orders
     WHERE session_id = $1 OR subscription_id = $1 OR payment_intent_id = $1`,
    [objectId],
  );
  for (const row of rows) {
    const order = toOrder(row);
    if (!order?.guildId) continue;
    if ((await orderState(client, order)) === "active") await applyOrder(client, order, order.guildId);
    else await withdrawOrder(client, order, order.guildId);
  }
  return rows.length;
}

export type ActivateOutcome =
  | { ok: true; plan: PlanId; endsAt: Date | null }
  | {
      ok: false;
      reason: "not-found" | "already-claimed" | "ended" | "hold" | "campaign-ended" | "plan-already-active";
    };

/**
 * Activates an order on a server at the buyer's request. The caller has
 * already checked the receipt email and that the claimer may act for
 * the server; everything that depends on stored state is decided here.
 */
export async function activateOrder(
  client: PlanDbLike,
  sessionId: string,
  guildId: string,
): Promise<ActivateOutcome> {
  const order = await getStripeOrder(client, sessionId);
  if (!order) return { ok: false, reason: "not-found" };
  if (order.guildId && order.guildId !== guildId) return { ok: false, reason: "already-claimed" };
  const state = await orderState(client, order);
  if (state !== "active") return { ok: false, reason: state };
  const endsAt = orderEndsAt(order);
  if (!planIsActive(order.plan, endsAt)) return { ok: false, reason: "campaign-ended" };

  const current = await readStoredPlan(client, guildId);
  // Before object states existed, a cancellation left no mark on the
  // order. It did set the server to Free after the claim, so that is
  // the evidence for an order from that time.
  if (
    order.paymentStatus === null &&
    order.guildId &&
    order.claimedAt &&
    current?.plan === "free" &&
    current.updatedAt.getTime() > order.claimedAt.getTime()
  ) {
    return { ok: false, reason: "ended" };
  }

  if (!orderImprovesPlan(current, order)) {
    // Already this server's order: nothing to change, report what it has.
    if (order.guildId && current) return { ok: true, plan: current.plan, endsAt: current.endsAt };
    return { ok: false, reason: "plan-already-active" };
  }
  const claimed = await tryClaimOrder(client, sessionId, guildId);
  if (claimed !== "claimed") return { ok: false, reason: claimed };
  await writeGuildPlan(client, guildId, order.plan, endsAt, order.sessionId);
  return { ok: true, plan: order.plan, endsAt };
}
