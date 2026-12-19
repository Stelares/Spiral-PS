import { createHash } from "node:crypto";
import type { Pool } from "pg";

/**
 * Spiral Shield — configurable eligibility rules engine (PURE).
 *
 * Decides whether an applicant may take a guarded action in a
 * community (giveaway entry, tournament slot, role grant, airdrop
 * allow-list) from the trust signals Spiral ID already computes.
 * It makes no network calls, no DB calls, and grants nothing itself:
 * the caller (Discord bot, website, API) supplies the applicant's
 * already-computed signals plus counters, and applies the decision.
 *
 * Design rules (roadmap §4):
 *  - Configurable per guild: minimum legacy score, seal required,
 *    method allowed, per-guild limits, velocity caps.
 *  - Value-tiered honesty: the social path (Community Verified, max
 *    40) is only ever enough for LOW-value use (<~US$ 10/account —
 *    see lib/social.ts). Medium value with a social pass is
 *    inconclusive, high value with a social pass is a hard deny.
 *  - NO auto-block without a review path: anything inconclusive —
 *    partial evidence, stale verification, a score hugging the bar,
 *    a guild-level velocity wave (which may be a legitimate rush) —
 *    returns `review`, never `deny`. Only a definite policy failure
 *    (below the bar, wrong method for the tier, missing required
 *    seal, a hard plan limit, one applicant hammering the endpoint)
 *    returns `deny`, and every deny carries a reason a human can
 *    act on and a review path (the audit entry + the guild admin).
 *  - Nothing here proves a unique human. Shield raises the cost of
 *    a Sybil entry; it does not eliminate bots.
 *
 * Integration note: counters (grantsThisMonth, attemptsLastHour,
 * guildAttemptsLastHour/Day) are inputs, not reads — the DB-backed
 * caller fills them from lib/plans.ts (monthlyVerifiedCount),
 * lib/social.ts velocity tables and the guild's own counters. That
 * keeps this module unit-testable and keeps the decision
 * deterministic for a given input.
 */

export type ShieldMethod = "wallet" | "social";
export type ShieldSeal = "verified-human" | "community-verified" | "none";
export type ShieldDecision = "allow" | "deny" | "review";
/** Low: <~US$ 10/account (channel access, small giveaway).
 *  Medium: real value, still reversible (tournament slot, larger
 *  giveaway). High: money or irreversible outcomes (airdrop, paid
 *  campaign, token whitelist) — wallet proof only. */
export type ShieldValueTier = "low" | "medium" | "high";

export type ShieldReason =
  | "all-checks-passed"
  | "below-min-score"
  | "seal-required"
  | "method-not-allowed"
  | "social-medium-value"
  | "near-threshold"
  | "partial-evidence"
  | "stale-verification"
  | "guild-monthly-limit"
  | "velocity-exceeded"
  | "guild-velocity-wave";

export interface ShieldApplicant {
  /** Legacy score on the 0–100 scale (wallet 0–100, social 0–40). */
  legacyScore: number;
  seal: ShieldSeal;
  method: ShieldMethod;
  /** True only when the evidence behind the score was fully read.
   *  A partial read is inconclusive — never an auto-allow. */
  evidenceComplete: boolean;
  /** False when the verification is older than its re-check window
   *  (30 days social; wallet scores refresh on re-check). Defaults
   *  to true when the caller does not track freshness. */
  verificationFresh?: boolean;
}

export interface ShieldContext {
  valueTier: ShieldValueTier;
  guildId: string;
  /** Grants already made this UTC calendar month (plan limit). */
  grantsThisMonth: number;
  /** True when this applicant was already granted this month —
   *  a re-verify must not be blocked by the guild's monthly cap. */
  alreadyGrantedThisMonth?: boolean;
  /** Attempts by this applicant in the last hour. */
  attemptsLastHour: number;
  /** Attempts across the whole guild in the last hour/day —
   *  wave detection (a spike may be a legitimate rush). */
  guildAttemptsLastHour: number;
  guildAttemptsLastDay: number;
}

export interface ShieldRules {
  /** Minimum legacy score, 0–100. Live default is the seal bar: 50. */
  minLegacyScore: number;
  /** Seal the guild demands. "any" means the score bar alone decides. */
  requiredSeal: ShieldSeal | "any";
  /** Guild policy. "wallet-only" closes the social path entirely;
   *  the value tier can only narrow this further, never widen it. */
  allowedMethods: "wallet-only" | "wallet-or-social";
  /** Monthly grant cap for the guild (Free plan: 100). Null = unlimited. */
  monthlyGrantLimit: number | null;
  /** One applicant hammering the endpoint: hard deny above this. */
  maxAttemptsPerHour: number;
  /** Guild-wide spike: review (not deny) above this — it may be legit. */
  maxGuildAttemptsPerHour: number;
  maxGuildAttemptsPerDay: number;
  /** A score within this many points above the bar is inconclusive:
   *  one lost role or one stale network read could flip it. */
  reviewMargin: number;
}

export const SHIELD_RULES_VERSION = "shield-rules-v1";

/** Defaults mirror the live policy: seal bar 50, Free plan cap 100,
 *  social allowed only where the tier permits it, wave thresholds
 *  from the social study (10/hour, 50/day per guild). */
export const DEFAULT_SHIELD_RULES: ShieldRules = {
  minLegacyScore: 50,
  requiredSeal: "any",
  allowedMethods: "wallet-or-social",
  monthlyGrantLimit: 100,
  maxAttemptsPerHour: 5,
  maxGuildAttemptsPerHour: 10,
  maxGuildAttemptsPerDay: 50,
  reviewMargin: 5,
};

/** Per-tier floors the guild config can never soften: high value
 *  always needs the wallet proof and the Verified Human seal, and
 *  medium value always needs the wallet proof or a human review. */
export function rulesForTier(rules: ShieldRules, tier: ShieldValueTier): ShieldRules {
  if (tier === "high") {
    return { ...rules, requiredSeal: "verified-human", allowedMethods: "wallet-only" };
  }
  return rules;
}

export interface ShieldAuditEntry {
  /** Stable event type for the audit log. */
  event: "shield.decision";
  decision: ShieldDecision;
  reason: ShieldReason;
  /** Short human-readable explanation; the admin-facing message. */
  detail: string;
  guildId: string;
  valueTier: ShieldValueTier;
  method: ShieldMethod;
  seal: ShieldSeal;
  legacyScore: number;
  rulesVersion: string;
  decidedAt: string;
}

export interface ShieldResult {
  decision: ShieldDecision;
  reason: ShieldReason;
  /** Human-readable, safe to show the applicant or an admin. */
  detail: string;
  /** Structured audit entry: the caller persists this (append-only
   *  log) so every allow/deny/review is explainable afterwards. */
  audit: ShieldAuditEntry;
}

const clampScore = (n: number) => Math.max(0, Math.min(100, n));

function decide(
  applicant: ShieldApplicant,
  context: ShieldContext,
  rules: ShieldRules,
): { decision: ShieldDecision; reason: ShieldReason; detail: string } {
  const score = clampScore(applicant.legacyScore);
  const fresh = applicant.verificationFresh ?? true;

  // 1. Hard plan limit — but never block a member already granted
  //    this month (re-verifies are free).
  if (
    rules.monthlyGrantLimit !== null &&
    !context.alreadyGrantedThisMonth &&
    context.grantsThisMonth >= rules.monthlyGrantLimit
  ) {
    return {
      decision: "deny",
      reason: "guild-monthly-limit",
      detail: `This server already verified ${context.grantsThisMonth}/${rules.monthlyGrantLimit} members this month.`,
    };
  }

  // 2. One applicant hammering the endpoint: definite abuse.
  if (context.attemptsLastHour > rules.maxAttemptsPerHour) {
    return {
      decision: "deny",
      reason: "velocity-exceeded",
      detail: `Too many attempts in the last hour (${context.attemptsLastHour}). Try again later.`,
    };
  }

  // 3. Guild-wide spike: inconclusive — a giveaway rush looks the
  //    same as a wave. Review, never auto-deny the whole guild.
  if (
    context.guildAttemptsLastHour > rules.maxGuildAttemptsPerHour ||
    context.guildAttemptsLastDay > rules.maxGuildAttemptsPerDay
  ) {
    return {
      decision: "review",
      reason: "guild-velocity-wave",
      detail: `Unusual volume in this server right now (${context.guildAttemptsLastHour}/hour). Held for admin review.`,
    };
  }

  // 4. Method vs value tier. High value + social is a hard deny:
  //    the social seal is priced at ~US$ 1–11 + lead time, so it is
  //    never sound for money or irreversible outcomes. Medium value
  //    + social is inconclusive: a human looks at it.
  if (applicant.method === "social") {
    if (context.valueTier === "high" || rules.allowedMethods === "wallet-only") {
      return {
        decision: "deny",
        reason: "method-not-allowed",
        detail:
          "This action needs the wallet proof (Verified Human). The no-wallet Community Verified seal is only for low-value use.",
      };
    }
    if (context.valueTier === "medium") {
      return {
        decision: "review",
        reason: "social-medium-value",
        detail: "Community Verified is a weaker proof — held for admin review for this value tier.",
      };
    }
  }

  // 5. Required seal.
  if (rules.requiredSeal !== "any" && applicant.seal !== rules.requiredSeal) {
    return {
      decision: "deny",
      reason: "seal-required",
      detail: `This action requires the ${rules.requiredSeal === "verified-human" ? "Verified Human" : "Community Verified"} seal.`,
    };
  }

  // 6. Score bar.
  if (score < rules.minLegacyScore) {
    return {
      decision: "deny",
      reason: "below-min-score",
      detail: `Score ${Math.round(score)} is below the required ${rules.minLegacyScore}.`,
    };
  }

  // 7. Inconclusive cases — all review, never deny, never allow:
  //    a score hugging the bar, a partial read, a stale verification.
  if (score < rules.minLegacyScore + rules.reviewMargin) {
    return {
      decision: "review",
      reason: "near-threshold",
      detail: `Score ${Math.round(score)} is just above the bar (${rules.minLegacyScore}) — held for review.`,
    };
  }
  if (!applicant.evidenceComplete) {
    return {
      decision: "review",
      reason: "partial-evidence",
      detail: "Some evidence could not be read — held for review until a complete re-check.",
    };
  }
  if (!fresh) {
    return {
      decision: "review",
      reason: "stale-verification",
      detail: "Verification is older than its re-check window — held for review until re-verified.",
    };
  }

  return { decision: "allow", reason: "all-checks-passed", detail: "All Shield checks passed." };
}

/**
 * Evaluates one applicant against the guild's rules for one guarded
 * action. Pure and deterministic: the same inputs always give the
 * same decision. `now` is injectable for tests.
 */
export function evaluateShield(
  applicant: ShieldApplicant,
  context: ShieldContext,
  rules: ShieldRules = DEFAULT_SHIELD_RULES,
  now = new Date(),
): ShieldResult {
  const effective = rulesForTier(rules, context.valueTier);
  const { decision, reason, detail } = decide(applicant, context, effective);
  const audit: ShieldAuditEntry = {
    event: "shield.decision",
    decision,
    reason,
    detail,
    guildId: context.guildId,
    valueTier: context.valueTier,
    method: applicant.method,
    seal: applicant.seal,
    legacyScore: clampScore(applicant.legacyScore),
    rulesVersion: SHIELD_RULES_VERSION,
    decidedAt: now.toISOString(),
  };
  return { decision, reason, detail, audit };
}

/* ---------------- audit log (persistence adapter) ----------------
 *
 * evaluateShield above stays pure — this section is the only part
 * that touches a database. The caller passes its pool (or null when
 * there is no DB); every function here is best-effort and never
 * throws, so a dead audit store can never fail the guarded action.
 *
 * Table: v2_shield_decisions (additive, CREATE TABLE IF NOT EXISTS
 * in lib/db.ts). One row per evaluation, append-only — rows are
 * never updated or deleted by this module.
 *
 * Privacy (deliberate, minimal):
 *  - NO wallet address, NO pass id, NO Discord user id in
 *    plaintext. The applicant is stored only as
 *    shieldApplicantHash(guildId, userId) — a scoped SHA-256, so
 *    repeat attempts by the same applicant in the same guild can
 *    still be counted (the velocity inputs) without the table
 *    identifying anyone on its own. The same hash in another guild
 *    differs (guildId is in the scope), so rows cannot be joined
 *    across servers either.
 *  - guild_id IS stored in plaintext: the audit log is reviewed
 *    per guild (an admin asks "what did Shield decide here?"), and
 *    a server id identifies a community, not a person.
 *  - `detail` is the same human-readable reason the applicant or
 *    an admin sees — it carries counts and scores, never identity.
 *  - The table doubles as the velocity counter source (see
 *    shieldAttemptCounts): attempts are evaluations of the guarded
 *    action, counted from the log itself, so no second counter
 *    table or new personal-data store is needed. Counts start at
 *    zero and accumulate from the first wired evaluation.
 */

export const SHIELD_AUDIT_VERSION = "shield-audit-v1" as const;

/** Scoped applicant hash for the audit log: stable per (guild,
 *  user), unlinkable across guilds, never the raw Discord id. */
export function shieldApplicantHash(guildId: string, userId: string): string {
  return createHash("sha256").update(`shield-applicant-v1:${guildId}:${userId}`).digest("hex");
}

/**
 * Appends one audit row. Returns false when there is no DB or the
 * insert failed (the caller logs it); never throws.
 */
export async function recordShieldDecision(
  db: Pool | null,
  entry: ShieldAuditEntry,
  applicantHash: string,
): Promise<boolean> {
  if (!db) return false;
  try {
    await db.query(
      `INSERT INTO v2_shield_decisions
         (guild_id, applicant_hash, decision, reason, detail, value_tier,
          method, seal, legacy_score, rules_version, decided_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        entry.guildId,
        applicantHash,
        entry.decision,
        entry.reason,
        entry.detail,
        entry.valueTier,
        entry.method,
        entry.seal,
        entry.legacyScore,
        entry.rulesVersion,
        entry.decidedAt,
      ],
    );
    return true;
  } catch (error) {
    console.warn(
      "[shield] audit insert failed (non-fatal)",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

export interface ShieldAttemptCounts {
  /** Evaluations for this applicant in this guild in the last hour. */
  applicantHour: number;
  /** Evaluations in this guild in the last hour. */
  guildHour: number;
  /** Evaluations in this guild in the last 24 hours. */
  guildDay: number;
}

const ZERO_COUNTS: ShieldAttemptCounts = { applicantHour: 0, guildHour: 0, guildDay: 0 };

/**
 * Velocity counters read from the audit log itself: how many Shield
 * evaluations happened for this applicant / guild in the last hour
 * and day. The current attempt is not counted yet (its row is
 * written after the evaluation). Returns zeros when there is no DB
 * or the query fails — the engine then decides without velocity
 * signal rather than blocking the action. Never throws. `now` is
 * injectable for tests.
 */
export async function shieldAttemptCounts(
  db: Pool | null,
  guildId: string,
  applicantHash: string,
  now = new Date(),
): Promise<ShieldAttemptCounts> {
  if (!db) return { ...ZERO_COUNTS };
  try {
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const { rows } = await db.query<{
      applicant_hour: string | number;
      guild_hour: string | number;
      guild_day: string | number;
    }>(
      `SELECT
         count(*) FILTER (WHERE applicant_hash = $2 AND decided_at >= $3)::int AS applicant_hour,
         count(*) FILTER (WHERE decided_at >= $3)::int AS guild_hour,
         count(*) FILTER (WHERE decided_at >= $4)::int AS guild_day
       FROM v2_shield_decisions WHERE guild_id = $1`,
      [guildId, applicantHash, hourAgo, dayAgo],
    );
    const row = rows[0];
    if (!row) return { ...ZERO_COUNTS };
    return {
      applicantHour: Number(row.applicant_hour ?? 0) || 0,
      guildHour: Number(row.guild_hour ?? 0) || 0,
      guildDay: Number(row.guild_day ?? 0) || 0,
    };
  } catch (error) {
    console.warn(
      "[shield] attempt counts failed (non-fatal, zeros)",
      error instanceof Error ? error.message : error,
    );
    return { ...ZERO_COUNTS };
  }
}
