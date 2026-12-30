import type { Pool, PoolClient } from "pg";
import { decryptField, discordDbHash } from "./crypto";
import {
  MANUAL_PLAN_SOURCE,
  isPlanId,
  planIsActive,
  writeGuildPlan,
  type ManualPlan,
  type PlanDbLike,
  type PlanId,
} from "./plans";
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
 *   a plan that came from it ends, and the best of these takes over:
 *   the plan the owner had set by hand, or an order still being paid.
 *
 * Orders from before object states existed count only when something
 * shows they had not ended (see the end of the DDL in lib/db.ts).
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
  /** The owner set this plan, or no order can have given it. */
  setByHand: boolean;
  /** The hand-set plan that the current order replaced. */
  replaced: ManualPlan | null;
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
  let broken = false;
  try {
    // lock_timeout is below the pool's query timeout, so a busy lock ends
    // as an error and not as an abandoned query. The idle timeout frees
    // the lock when this function is stopped halfway.
    await client.query(
      "BEGIN; SET LOCAL lock_timeout = '4s'; SET LOCAL idle_in_transaction_session_timeout = '15s'",
    );
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["stripe-billing"]);
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {
      broken = true;
    });
    throw error;
  } finally {
    // A connection that could not roll back may still hold the lock.
    client.release(broken);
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

/** `known` is false for an order from before object states existed when
 *  nothing shows whether it had ended. */
async function orderState(
  db: PlanDbLike,
  order: StripeOrder,
): Promise<{ state: StripeObjectState; known: boolean }> {
  const ids = [order.sessionId, order.subscriptionId, order.paymentIntentId].filter(
    (id): id is string => id !== null,
  );
  const { rows } = await db.query<{ object_id: string; state: string }>(
    "SELECT object_id, state FROM v2_stripe_object_states WHERE object_id = ANY($1::text[])",
    [ids],
  );
  const known = order.paymentStatus !== null || rows.length > 0;
  if (rows.some((row) => row.state === "ended")) return { state: "ended", known };
  const pending =
    order.paymentStatus === "unpaid" && !rows.some((row) => row.object_id === order.sessionId);
  if (pending || rows.some((row) => row.state === "hold")) return { state: "hold", known };
  return { state: "active", known };
}

async function readStoredPlan(db: PlanDbLike, guildId: string): Promise<StoredPlan | null> {
  const { rows } = await db.query<{
    plan: string;
    ends_at: Date | null;
    order_session_id: string | null;
    manual_plan: string | null;
    manual_ends_at: Date | null;
    updated_at: Date;
    set_by_hand: boolean;
  }>(
    // A row without a source was written before sources were stored. It
    // was set by hand if the admin log has that change as its last
    // write, or if the server had no order for that plan at the time.
    `SELECT p.plan, p.ends_at, p.order_session_id, p.manual_plan, p.manual_ends_at, p.updated_at,
       (p.order_session_id = '${MANUAL_PLAN_SOURCE}' OR (p.order_session_id IS NULL AND (
         EXISTS (
           SELECT 1 FROM v2_admin_audit a
           WHERE a.action = 'guild_plan.set' AND a.target = $2
             AND a.after_json->>'plan' = p.plan AND a.created_at >= p.updated_at)
         OR NOT EXISTS (
           SELECT 1 FROM v2_stripe_orders o
           WHERE (o.guild_id_hash = $1 OR (o.guild_id = $2 AND o.guild_id_hash IS NULL))
             AND o.plan = p.plan AND o.created_at <= p.updated_at)
       ))) IS TRUE AS set_by_hand
     FROM v2_guild_plans p
     WHERE p.guild_id_hash = $1 OR (p.guild_id = $2 AND p.guild_id_hash IS NULL) FOR UPDATE OF p`,
    [discordDbHash("guild", guildId), guildId],
  );
  const row = rows[0];
  if (!row || !isPlanId(row.plan)) return null;
  return {
    plan: row.plan,
    endsAt: row.ends_at ? new Date(row.ends_at) : null,
    source: row.order_session_id,
    setByHand: row.set_by_hand,
    replaced:
      row.manual_plan && isPlanId(row.manual_plan)
        ? { plan: row.manual_plan, endsAt: row.manual_ends_at ? new Date(row.manual_ends_at) : null }
        : null,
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

/** Gives the server the order's plan, and keeps a plan set by hand that
 *  it replaces. */
async function putOrderOnServer(
  client: PlanDbLike,
  order: StripeOrder,
  guildId: string,
  current: StoredPlan | null,
): Promise<void> {
  let replaced = current?.replaced ?? null;
  if (current?.setByHand) {
    const worthKeeping = current.plan !== "free" && planIsActive(current.plan, current.endsAt);
    replaced = worthKeeping ? { plan: current.plan, endsAt: current.endsAt } : null;
  }
  await writeGuildPlan(client, guildId, order.plan, orderEndsAt(order), order.sessionId, replaced);
}

async function applyOrder(client: PlanDbLike, order: StripeOrder, guildId: string): Promise<void> {
  const current = await readStoredPlan(client, guildId);
  if (!planIsActive(order.plan, orderEndsAt(order)) || !orderImprovesPlan(current, order)) return;
  await putOrderOnServer(client, order, guildId, current);
}

/** The order no longer counts: end the plan it gave, if it is the
 *  current one, and fall back to the best plan the server still has. */
async function withdrawOrder(client: PlanDbLike, order: StripeOrder, guildId: string): Promise<void> {
  const current = await readStoredPlan(client, guildId);
  if (!current || current.plan === "free") return;
  const cameFromOrder =
    current.source === order.sessionId ||
    (current.source === null && current.plan === order.plan && !current.setByHand);
  if (!cameFromOrder) return;
  const { rows } = await client.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM v2_stripe_orders
     WHERE guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)`,
    [discordDbHash("guild", guildId), guildId],
  );
  const { replaced } = current;
  const manual = replaced && planIsActive(replaced.plan, replaced.endsAt) ? replaced : null;
  let best = manual && { ...manual, source: MANUAL_PLAN_SOURCE };
  for (const row of rows) {
    const candidate = toOrder(row);
    if (!candidate || candidate.sessionId === order.sessionId) continue;
    if (!planIsActive(candidate.plan, orderEndsAt(candidate))) continue;
    if (!orderImprovesPlan(best, candidate)) continue;
    const { state, known } = await orderState(client, candidate);
    if (state !== "active" || !known) continue;
    best = { plan: candidate.plan, endsAt: orderEndsAt(candidate), source: candidate.sessionId };
  }
  await writeGuildPlan(
    client,
    guildId,
    best?.plan ?? "free",
    best?.endsAt ?? null,
    best?.source ?? order.sessionId,
    best?.source === MANUAL_PLAN_SOURCE ? null : manual,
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
    if ((await orderState(client, order)).state === "active") await applyOrder(client, order, order.guildId);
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
  const { state, known } = await orderState(client, order);
  if (state !== "active") return { ok: false, reason: state };
  const endsAt = orderEndsAt(order);
  if (!planIsActive(order.plan, endsAt)) return { ok: false, reason: "campaign-ended" };

  const current = await readStoredPlan(client, guildId);
  if (!orderImprovesPlan(current, order)) {
    // Already this server's order: nothing to change, report what it has.
    if (order.guildId && current) return { ok: true, plan: current.plan, endsAt: current.endsAt };
    return { ok: false, reason: "plan-already-active" };
  }
  // The order was activated before object states existed, the server's
  // plan changed after that, and nothing shows the order is still paid.
  if (
    !known &&
    order.guildId &&
    order.claimedAt &&
    current &&
    current.updatedAt.getTime() > order.claimedAt.getTime()
  ) {
    return { ok: false, reason: "ended" };
  }
  const claimed = await tryClaimOrder(client, sessionId, guildId);
  if (claimed !== "claimed") return { ok: false, reason: claimed };
  // From here on the order is tracked like any other. The order's own date
  // lets every Stripe event about it take precedence.
  if (!known) {
    await setStripeObjectState(
      client,
      order.subscriptionId ?? order.sessionId,
      "active",
      "claimed",
      order.createdAt,
    );
  }
  await putOrderOnServer(client, order, guildId, current);
  return { ok: true, plan: order.plan, endsAt };
}
