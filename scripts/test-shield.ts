/**
 * Spiral Shield — pure unit tests, no network, no DB.
 * Verifies: allow/deny/review split, inconclusive => review (never
 * auto-deny, never auto-allow), tier floors the guild config cannot
 * soften, hard limits, wave => review, and the audit entry shape.
 * Run: bun scripts/test-shield.ts
 */
import {
  DEFAULT_SHIELD_RULES,
  evaluateShield,
  type ShieldApplicant,
  type ShieldContext,
  type ShieldRules,
} from "../lib/shield";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}

const walletVerified: ShieldApplicant = {
  legacyScore: 82,
  seal: "verified-human",
  method: "wallet",
  evidenceComplete: true,
  verificationFresh: true,
};
const baseContext = (patch: Partial<ShieldContext> = {}): ShieldContext => ({
  valueTier: "low",
  guildId: "guild_123",
  grantsThisMonth: 10,
  attemptsLastHour: 1,
  guildAttemptsLastHour: 2,
  guildAttemptsLastDay: 20,
  ...patch,
});
const rules = (patch: Partial<ShieldRules> = {}): ShieldRules => ({ ...DEFAULT_SHIELD_RULES, ...patch });

// 1. Clean wallet applicant, low value: allow.
const allow = evaluateShield(walletVerified, baseContext());
check("clean wallet applicant allows", allow.decision === "allow" && allow.reason === "all-checks-passed");
check("audit entry is shield.decision with rules version", allow.audit.event === "shield.decision" && allow.audit.rulesVersion === "shield-rules-v1" && allow.audit.guildId === "guild_123");

// 2. Below the bar: deny with a usable reason.
const low = evaluateShield({ ...walletVerified, legacyScore: 30 }, baseContext());
check("score below bar denies", low.decision === "deny" && low.reason === "below-min-score");

// 3. Missing required seal: deny.
const noSeal = evaluateShield({ ...walletVerified, seal: "none", legacyScore: 60 }, baseContext(), rules({ requiredSeal: "verified-human" }));
check("missing required seal denies", noSeal.decision === "deny" && noSeal.reason === "seal-required");

// 4. Social, low value: allow (the social path is for low value).
//    Score 35 clears the 28 bar + 5 review margin; a score exactly
//    at the bar is inconclusive by design (see check 9b).
const socialSealed: ShieldApplicant = { legacyScore: 35, seal: "community-verified", method: "social", evidenceComplete: true, verificationFresh: true };
const socialLow = evaluateShield(socialSealed, baseContext(), rules({ minLegacyScore: 28 }));
check("social sealed allows for low value", socialLow.decision === "allow", `got ${socialLow.decision}/${socialLow.reason}`);
const socialAtBar = evaluateShield({ ...socialSealed, legacyScore: 28 }, baseContext(), rules({ minLegacyScore: 28 }));
check("social score exactly at the bar reviews", socialAtBar.decision === "review" && socialAtBar.reason === "near-threshold");

// 5. Social, high value: hard deny — tier floor, even if the guild
//    configured wallet-or-social.
const socialHigh = evaluateShield(socialSealed, baseContext({ valueTier: "high" }), rules({ minLegacyScore: 28 }));
check("social denies for high value", socialHigh.decision === "deny" && socialHigh.reason === "method-not-allowed");

// 6. Social, medium value: review, not deny.
const socialMed = evaluateShield(socialSealed, baseContext({ valueTier: "medium" }), rules({ minLegacyScore: 28 }));
check("social reviews for medium value", socialMed.decision === "review" && socialMed.reason === "social-medium-value");

// 7. Guild wallet-only policy closes the social path even for low value.
const socialWalletOnly = evaluateShield(socialSealed, baseContext(), rules({ minLegacyScore: 28, allowedMethods: "wallet-only" }));
check("wallet-only guild denies social", socialWalletOnly.decision === "deny" && socialWalletOnly.reason === "method-not-allowed");

// 8. High tier forces the Verified Human seal even when the guild
//    asked for "any" seal.
const walletNoSealHigh = evaluateShield({ ...walletVerified, seal: "none", legacyScore: 80 }, baseContext({ valueTier: "high" }));
check("high tier forces verified-human seal", walletNoSealHigh.decision === "deny" && walletNoSealHigh.reason === "seal-required");

// 9. Inconclusive => review, never deny and never allow:
//    near-threshold score.
const near = evaluateShield({ ...walletVerified, legacyScore: 52 }, baseContext());
check("near-threshold score reviews", near.decision === "review" && near.reason === "near-threshold", `got ${near.decision}`);
//    partial evidence.
const partial = evaluateShield({ ...walletVerified, evidenceComplete: false }, baseContext());
check("partial evidence reviews", partial.decision === "review" && partial.reason === "partial-evidence");
//    stale verification.
const stale = evaluateShield({ ...walletVerified, verificationFresh: false }, baseContext());
check("stale verification reviews", stale.decision === "review" && stale.reason === "stale-verification");

// 10. Monthly plan limit: deny, unless the member was already
//     granted this month (re-verifies are free).
const capped = evaluateShield(walletVerified, baseContext({ grantsThisMonth: 100 }));
check("guild monthly limit denies", capped.decision === "deny" && capped.reason === "guild-monthly-limit");
const reverify = evaluateShield(walletVerified, baseContext({ grantsThisMonth: 100, alreadyGrantedThisMonth: true }));
check("already-granted member is not blocked by the cap", reverify.decision === "allow", `got ${reverify.decision}`);
const unlimited = evaluateShield(walletVerified, baseContext({ grantsThisMonth: 5000 }), rules({ monthlyGrantLimit: null }));
check("unlimited plan never hits the cap", unlimited.decision === "allow");

// 11. Velocity: one applicant hammering => deny; guild-wide wave => review.
const hammer = evaluateShield(walletVerified, baseContext({ attemptsLastHour: 9 }));
check("applicant velocity denies", hammer.decision === "deny" && hammer.reason === "velocity-exceeded");
const wave = evaluateShield(walletVerified, baseContext({ guildAttemptsLastHour: 40 }));
check("guild wave reviews, not denies", wave.decision === "review" && wave.reason === "guild-velocity-wave");
const waveDay = evaluateShield(walletVerified, baseContext({ guildAttemptsLastDay: 80 }));
check("guild daily wave reviews", waveDay.decision === "review" && waveDay.reason === "guild-velocity-wave");

// 12. Determinism: same inputs, same decision and audit shape.
const again = evaluateShield(walletVerified, baseContext(), rules(), new Date("2026-12-18T00:00:00.000Z"));
check("deterministic decision + fixed audit timestamp", again.decision === "allow" && again.audit.decidedAt === "2026-12-18T00:00:00.000Z");

// 13. Score clamping: out-of-range input cannot smuggle an allow.
const over = evaluateShield({ ...walletVerified, legacyScore: 140 }, baseContext());
check("score clamped to 100", over.audit.legacyScore === 100 && over.decision === "allow");
const under = evaluateShield({ ...walletVerified, legacyScore: -20 }, baseContext());
check("negative score denies", under.decision === "deny" && under.reason === "below-min-score");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
