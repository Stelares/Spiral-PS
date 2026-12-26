/**
 * Local tests for the guild plans (Phase 6: Growth plan) and the
 * documented API overage model — no DB, no Stripe, no network.
 * Pure checks only: plan definitions, the Stripe price-id map, and
 * the overage helpers in lib/api-keys.ts.
 *
 * Run: bun scripts/test-plans.ts
 */
import {
  API_INCLUDED_CALLS_PER_MONTH,
  API_KEY_RATE_LIMIT,
  API_OVERAGE_RATE_USD_PER_1K,
  apiOverageCalls,
  apiOverageCostUsd,
  PUBLIC_RATE_LIMIT,
} from "../lib/api-keys";
import {
  isPlanId,
  PLAN_IDS,
  planIsActive,
  PLANS,
  type PlanDef,
} from "../lib/plans";
import {
  PRICE_ID_TO_PLAN,
  planFromPriceId,
  planFromSessionMetadata,
  STRIPE_PRICE_IDS,
} from "../lib/stripe";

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

function samePlan(a: PlanDef, b: PlanDef): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.monthlyLimit === b.monthlyLimit &&
    a.customMinScore === b.customMinScore &&
    a.timeBoxed === b.timeBoxed
  );
}

// ---------- Plan registry ----------

check(
  "PLAN_IDS is free, community, growth, campaign, platform in order",
  JSON.stringify(PLAN_IDS) ===
    JSON.stringify(["free", "community", "growth", "campaign", "platform"]),
);
check("growth is a known plan id", isPlanId("growth"));
check("unknown plan id is rejected", !isPlanId("enterprise"));

// ---------- Growth plan definition ----------

check("growth is named Growth", PLANS.growth.name === "Growth");
check("growth has unlimited monthly verifications", PLANS.growth.monthlyLimit === null);
check("growth allows a custom minimum score", PLANS.growth.customMinScore === true);
check("growth is not time-boxed", PLANS.growth.timeBoxed === false);
check(
  "growth without an end date is active (only campaign needs one)",
  planIsActive("growth", null) === true,
);

// ---------- Existing plans unchanged ----------

check(
  "free plan unchanged",
  samePlan(PLANS.free, {
    id: "free",
    name: "Free",
    monthlyLimit: 100,
    customMinScore: false,
    timeBoxed: false,
  }),
);
check(
  "community plan unchanged",
  samePlan(PLANS.community, {
    id: "community",
    name: "Community",
    monthlyLimit: null,
    customMinScore: true,
    timeBoxed: false,
  }),
);
check(
  "campaign plan unchanged",
  samePlan(PLANS.campaign, {
    id: "campaign",
    name: "Campaign",
    monthlyLimit: null,
    customMinScore: true,
    timeBoxed: true,
  }),
);
check(
  "platform plan unchanged",
  samePlan(PLANS.platform, {
    id: "platform",
    name: "Platform",
    monthlyLimit: null,
    customMinScore: true,
    timeBoxed: false,
  }),
);

// ---------- Growth Stripe price: live since 2026-12-26 ----------

check(
  "growth price id is the real Stripe price ($19/mo)",
  STRIPE_PRICE_IDS.growth === "price_1Ur4H7BDLJgwjfhREuFGKZd7",
);
check(
  "existing price ids are unchanged",
  STRIPE_PRICE_IDS.community === "price_1UnLC2BDLJgwjfhR2rYE7rU3" &&
    STRIPE_PRICE_IDS.campaign === "price_1UnLC2BDLJgwjfhRmV6DpbM5" &&
    STRIPE_PRICE_IDS.platform === "price_1UnLC2BDLJgwjfhRG6wKw3Dr",
);
check(
  "price-id map has no null key",
  !Object.prototype.hasOwnProperty.call(PRICE_ID_TO_PLAN, "null"),
);
check(
  "price-id map maps the growth price to growth",
  PRICE_ID_TO_PLAN["price_1Ur4H7BDLJgwjfhREuFGKZd7"] === "growth",
);
check(
  "existing prices still map to their plans",
  PRICE_ID_TO_PLAN["price_1UnLC2BDLJgwjfhR2rYE7rU3"] === "community" &&
    PRICE_ID_TO_PLAN["price_1UnLC2BDLJgwjfhRmV6DpbM5"] === "campaign" &&
    PRICE_ID_TO_PLAN["price_1UnLC2BDLJgwjfhRG6wKw3Dr"] === "platform",
);
check("null price never maps to a paid plan", planFromPriceId(null) === null);
check(
  "undefined price never maps to a paid plan",
  planFromPriceId(undefined) === null,
);
check(
  "unknown price never maps to a paid plan",
  planFromPriceId("price_unknown") === null,
);
check(
  'the string "null" never maps to a paid plan',
  planFromPriceId("null") === null,
);
check(
  "empty price never maps to a paid plan",
  planFromPriceId("") === null,
);

// Session metadata: growth resolves when a session actually
// carries it, which the Growth Payment Link sets in metadata.
// "free" and unknown stay null.
check(
  "session metadata plan=growth resolves (dashboard link required)",
  planFromSessionMetadata({ plan: "growth" }) === "growth",
);
check(
  "session metadata plan=free is not a paid plan",
  planFromSessionMetadata({ plan: "free" }) === null,
);
check(
  "session metadata unknown plan is not a paid plan",
  planFromSessionMetadata({ plan: "enterprise" }) === null,
);

// ---------- Rate limits unchanged ----------

check("public rate limit is still 60/min", PUBLIC_RATE_LIMIT === 60);
check("keyed rate limit is still 600/min", API_KEY_RATE_LIMIT === 600);

// ---------- Overage model (documented only, not billed) ----------

check(
  "included calls per plan are documented",
  API_INCLUDED_CALLS_PER_MONTH.free === 0 &&
    API_INCLUDED_CALLS_PER_MONTH.community === 100_000 &&
    API_INCLUDED_CALLS_PER_MONTH.growth === 500_000 &&
    API_INCLUDED_CALLS_PER_MONTH.campaign === 250_000 &&
    API_INCLUDED_CALLS_PER_MONTH.platform === 2_000_000,
);
check(
  "placeholder overage rate is $0.50 per 1k calls",
  API_OVERAGE_RATE_USD_PER_1K === 0.5,
);
check(
  "within quota there is no overage",
  apiOverageCalls(100_000, 99_999) === 0,
);
check(
  "exactly at quota there is no overage",
  apiOverageCalls(100_000, 100_000) === 0,
);
check(
  "one call over is one overage call",
  apiOverageCalls(100_000, 100_001) === 1,
);
check(
  "overage counts the calls past the quota",
  apiOverageCalls(500_000, 502_500) === 2_500,
);
check(
  "negative usage is treated as zero overage",
  apiOverageCalls(100_000, -50) === 0,
);
check(
  "fractional usage is floored before the quota check",
  apiOverageCalls(100_000, 100_000.9) === 0,
);
check(
  "within quota the overage cost is $0",
  apiOverageCostUsd(100_000, 50_000) === 0,
);
check(
  "one overage call costs one started 1k block ($0.50)",
  apiOverageCostUsd(100_000, 100_001) === 0.5,
);
check(
  "exactly 1,000 overage calls cost one block ($0.50)",
  apiOverageCostUsd(100_000, 101_000) === 0.5,
);
check(
  "1,001 overage calls cost two blocks ($1.00)",
  apiOverageCostUsd(100_000, 101_001) === 1,
);
check(
  "growth quota overage math: 2,500 over costs three blocks ($1.50)",
  apiOverageCostUsd(API_INCLUDED_CALLS_PER_MONTH.growth, 502_500) === 1.5,
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
