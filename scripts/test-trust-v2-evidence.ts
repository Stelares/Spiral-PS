/**
 * Spiral Trust Engine v2 — evidence + decision tests (P3).
 *
 * Verifies the V2 verification decision (bar A, review §2.4):
 *  - "Verified Human" in V2 follows bar A ONLY: wallet linked AND
 *    on-chain score >= 50 AND a fresh human check passed AND wallet
 *    first-seen age >= 90 days. Every other combination yields the
 *    honest lower state.
 *  - The decision names its evidence per input (contributed /
 *    missing / expired / revoked / below-bar / unknown) and carries
 *    a confidence label — and NEVER claims absolute humanity or
 *    uniqueness (limits are always present).
 *  - Unknown wallet age caps (never fraud) and blocks bar A.
 *  - Revocation recomputes the state down: revoked human check,
 *    unlinked wallet, revoked social seal.
 *  - V2 decisions are OFF by default (`SPIRALID_TRUST_V2_DECISIONS`
 *    must be exactly "1"); shadow/parallel observation is separate.
 *  - No weight was invented: the human check never changes a
 *    dimension score, and the engine version is unchanged.
 *
 * Pure unit tests, no network, no DB.
 * Run: bun scripts/test-trust-v2-evidence.ts
 */
import { scoreFromSignals, type RawSignal } from "../lib/score";
import {
  TRUST_ENGINE_VERSION,
  TRUST_ENGINE_WEIGHTS,
  applyRevocation,
  decideVerificationV2,
  evaluateVerificationV2,
  humanCheckStatus,
  trustEngineFromWallet,
  trustV2DecisionsEnabled,
  WALLET_AGE_VERIFIED_HUMAN_FLOOR_DAYS,
  type HumanCheckEvidence,
  type VerificationEvidenceV2,
} from "../lib/trust-engine";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const NOW = new Date("2026-12-18T12:00:00Z");
const FRESH: HumanCheckEvidence = {
  provider: "turnstile",
  passedAt: new Date("2026-12-18T11:00:00Z"),
  expiresAt: new Date("2027-01-17T11:00:00Z"),
};
const EXPIRED: HumanCheckEvidence = {
  provider: "turnstile",
  passedAt: new Date("2026-11-01T11:00:00Z"),
  expiresAt: new Date("2026-12-01T11:00:00Z"),
};
const REVOKED: HumanCheckEvidence = {
  provider: "turnstile",
  passedAt: new Date("2026-12-18T11:00:00Z"),
  expiresAt: new Date("2027-01-17T11:00:00Z"),
  revoked: true,
  revokeReason: "abuse finding",
};

const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const withSignals = (patch: Record<string, Partial<RawSignal>>) => {
  const raw = structuredClone(empty);
  for (const [id, p] of Object.entries(patch)) Object.assign(raw[id], p);
  return scoreFromSignals(raw);
};
// Sealed wallet: multi-network, legacy 1.0.
const sealedHumanity = withSignals({
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});
// Below-seal wallet: legacy 0.24.
const lowHumanity = withSignals({ base: { txCount: 500, hasBalance: true } });

// --- 1. Bar A: all four legs → Verified Human ---
const barA: VerificationEvidenceV2 = {
  walletLinked: true,
  legacyScore: sealedHumanity.score,
  walletAgeDays: 120,
  humanCheck: FRESH,
  now: NOW,
};
const dBarA = evaluateVerificationV2(barA);
check("bar A: state is verified-human", dBarA.state === "verified-human", `state=${dBarA.state}`);
check("bar A: verifiedHuman true", dBarA.verifiedHuman === true);
check("bar A: all four conditions met", dBarA.barA.met && dBarA.barA.walletLinked && dBarA.barA.scoreAtLeast50 && dBarA.barA.humanCheckFresh && dBarA.barA.walletAgeAtLeast90);
check("bar A: all four bar-A inputs contributed", ["wallet-linked", "on-chain-score", "human-check", "wallet-age"].every((input) => dBarA.evidence.find((e) => e.input === input)?.status === "contributed"), JSON.stringify(dBarA.evidence.map((e) => `${e.input}:${e.status}`)));
check("bar A: social is not required (missing is fine)", dBarA.evidence.find((e) => e.input === "social")?.status === "missing");
check("bar A: confidence high", dBarA.confidence === "high");
check("bar A: age floor constant is 90 days", WALLET_AGE_VERIFIED_HUMAN_FLOOR_DAYS === 90);

// --- 2. Each missing/expired leg drops to the honest lower state ---
const noHumanCheck = evaluateVerificationV2({ ...barA, humanCheck: null });
check("missing human check: not verified-human", !noHumanCheck.verifiedHuman && noHumanCheck.state === "wallet-linked", `state=${noHumanCheck.state}`);
check("missing human check: evidence names it missing", noHumanCheck.evidence.find((e) => e.input === "human-check")?.status === "missing");
check("missing human check: barA.humanCheckFresh false", noHumanCheck.barA.humanCheckFresh === false);
check("missing human check: confidence medium (wallet+score still held)", noHumanCheck.confidence === "medium");

const expiredCheck = evaluateVerificationV2({ ...barA, humanCheck: EXPIRED });
check("expired human check: not verified-human", !expiredCheck.verifiedHuman && expiredCheck.state === "wallet-linked", `state=${expiredCheck.state}`);
check("expired human check: evidence names it expired", expiredCheck.evidence.find((e) => e.input === "human-check")?.status === "expired");
check("expired human check: status helper says expired", humanCheckStatus(EXPIRED, NOW).status === "expired");

const revokedCheck = evaluateVerificationV2({ ...barA, humanCheck: REVOKED });
check("revoked human check: not verified-human", !revokedCheck.verifiedHuman && revokedCheck.state === "wallet-linked", `state=${revokedCheck.state}`);
check("revoked human check: evidence names it revoked", revokedCheck.evidence.find((e) => e.input === "human-check")?.status === "revoked");

const noWallet = evaluateVerificationV2({ ...barA, walletLinked: false, legacyScore: 0, walletAgeDays: null });
check("unlinked wallet: not verified-human", !noWallet.verifiedHuman && noWallet.state === "human-check-passed", `state=${noWallet.state}`);
check("unlinked wallet: wallet evidence missing", noWallet.evidence.find((e) => e.input === "wallet-linked")?.status === "missing");
check("unlinked wallet: fresh human check still named", noWallet.evidence.find((e) => e.input === "human-check")?.status === "contributed");

const lowScore = evaluateVerificationV2({
  walletLinked: true,
  legacyScore: lowHumanity.score,
  walletAgeDays: 400,
  humanCheck: FRESH,
  now: NOW,
});
check("score below 50: not verified-human", !lowScore.verifiedHuman && lowScore.state === "wallet-linked", `state=${lowScore.state} legacy=${lowHumanity.score}`);
check("score below 50: score evidence below-bar", lowScore.evidence.find((e) => e.input === "on-chain-score")?.status === "below-bar");

// --- 3. Wallet-age floor: 89 days fails, 90 days passes; unknown caps, never fraud ---
const age89 = evaluateVerificationV2({ ...barA, walletAgeDays: 89 });
check("age 89d: not verified-human", !age89.verifiedHuman && age89.state === "wallet-linked", `state=${age89.state}`);
check("age 89d: age evidence below-bar", age89.evidence.find((e) => e.input === "wallet-age")?.status === "below-bar");
const age90 = evaluateVerificationV2({ ...barA, walletAgeDays: 90 });
check("age 90d: verified-human (boundary)", age90.verifiedHuman === true && age90.state === "verified-human");
const ageUnknown = evaluateVerificationV2({ ...barA, walletAgeDays: null });
check("unknown age: not verified-human", !ageUnknown.verifiedHuman && ageUnknown.state === "wallet-linked", `state=${ageUnknown.state}`);
check("unknown age: evidence status unknown, never fraud", ageUnknown.evidence.find((e) => e.input === "wallet-age")?.status === "unknown");
check("unknown age: detail says unknown is not fraud", (ageUnknown.evidence.find((e) => e.input === "wallet-age")?.detail ?? "").includes("never fraud"));
check("unknown age: walletAgeKnown false", ageUnknown.walletAgeKnown === false);
check("unknown age: capped, not zeroed — wallet-linked state kept", ageUnknown.state === "wallet-linked");

// --- 4. Lower states name their evidence ---
const socialOnly = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, socialSealed: true, now: NOW });
check("social sealed only: community-verified", socialOnly.state === "community-verified" && !socialOnly.verifiedHuman, `state=${socialOnly.state}`);
check("social sealed only: social evidence contributed", socialOnly.evidence.find((e) => e.input === "social")?.status === "contributed");
const humanOnly = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, humanCheck: FRESH, now: NOW });
check("human check only: human-check-passed", humanOnly.state === "human-check-passed" && !humanOnly.verifiedHuman, `state=${humanOnly.state}`);
const nothing = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, now: NOW });
check("no evidence: account-verified", nothing.state === "account-verified" && !nothing.verifiedHuman, `state=${nothing.state}`);
check("no evidence: confidence none", nothing.confidence === "none");
check("no evidence: all inputs named missing", nothing.evidence.every((e) => e.status === "missing"), JSON.stringify(nothing.evidence.map((e) => `${e.input}:${e.status}`)));

// --- 5. No output claims absolute humanity or uniqueness ---
const allDecisions = [dBarA, noHumanCheck, expiredCheck, revokedCheck, noWallet, lowScore, age89, age90, ageUnknown, socialOnly, humanOnly, nothing];
for (const d of allDecisions) {
  // The honest limits/notes say "not proof of a unique human" and
  // "does not prove a unique human" — those negations are the point.
  // Strip them first, then no positive absolute claim may remain.
  const text = JSON.stringify(d)
    .replace(/not proof of (a )?unique human/gi, "")
    .replace(/does not prove (a )?unique human/gi, "")
    .replace(/not humanity, not uniqueness/gi, "");
  check(
    `no absolute claim in ${d.state} output`,
    !/proof of (a )?unique human|certainly human|guaranteed human|is definitely a human|proves (a )?unique human/i.test(text),
  );
}
check("every decision carries honest limits", allDecisions.every((d) => d.limits.length >= 2 && d.limits.some((l) => l.includes("unique human"))));
check("bar A note still says 'not proof of a unique human'", dBarA.note.includes("not proof of a unique human"));
check("version is trust-engine-v2.1 (balance signal, 2026-12-21 — weights still 40/30/30)", dBarA.version === TRUST_ENGINE_VERSION && TRUST_ENGINE_VERSION === "trust-engine-v2.1");
check("weights unchanged (40/30/30, sum 1)", TRUST_ENGINE_WEIGHTS.reputation === 0.4 && TRUST_ENGINE_WEIGHTS.trust === 0.3 && TRUST_ENGINE_WEIGHTS.sybilResistance === 0.3);

// --- 6. Human-check status edge cases (fail closed) ---
check("status fresh for valid record", humanCheckStatus(FRESH, NOW).status === "fresh");
check("status missing for null", humanCheckStatus(null, NOW).status === "missing");
check("status missing for undefined", humanCheckStatus(undefined, NOW).status === "missing");
check("status revoked wins over expiry", humanCheckStatus({ ...EXPIRED, revoked: true }, NOW).status === "revoked");
check("status unknown-expiry for null expiresAt", humanCheckStatus({ provider: "turnstile", passedAt: NOW, expiresAt: null }, NOW).status === "unknown-expiry");
check("null-expiry check is not fresh", evaluateVerificationV2({ ...barA, humanCheck: { provider: "turnstile", passedAt: new Date("2026-12-18T11:00:00Z"), expiresAt: null } }).verifiedHuman === false);
check("status not-yet-valid for future passedAt", humanCheckStatus({ provider: "turnstile", passedAt: new Date("2026-12-19T00:00:00Z"), expiresAt: new Date("2027-01-18T00:00:00Z") }, NOW).status === "not-yet-valid");

// --- 7. Revocation propagates: apply event → re-evaluate → state drops ---
const afterRevoke = evaluateVerificationV2(applyRevocation(barA, { kind: "human-check-revoked", reason: "abuse finding" }));
check("revoke human check: state drops to wallet-linked", afterRevoke.state === "wallet-linked" && !afterRevoke.verifiedHuman, `state=${afterRevoke.state}`);
check("revoke human check: evidence names revoked + reason", (afterRevoke.evidence.find((e) => e.input === "human-check")?.detail ?? "").includes("abuse finding"));
const afterUnlink = evaluateVerificationV2(applyRevocation(barA, { kind: "wallet-unlinked" }));
check("unlink wallet: state drops to human-check-passed (check survives)", afterUnlink.state === "human-check-passed" && !afterUnlink.verifiedHuman, `state=${afterUnlink.state}`);
check("unlink wallet: score and age evidence gone", afterUnlink.evidence.find((e) => e.input === "on-chain-score")?.status === "missing" && afterUnlink.evidence.find((e) => e.input === "wallet-age")?.status === "missing");
const afterSocialRevoke = evaluateVerificationV2(
  applyRevocation({ walletLinked: false, legacyScore: 0, socialSealed: true, now: NOW }, { kind: "social-revoked" }),
);
check("revoke social seal: state drops to account-verified", afterSocialRevoke.state === "account-verified" && !afterSocialRevoke.verifiedHuman, `state=${afterSocialRevoke.state}`);
// Re-passing a fresh check after revocation restores the state (new evidence, new row).
const rePassed = evaluateVerificationV2({ ...barA, humanCheck: FRESH });
check("fresh re-check after revocation restores verified-human", rePassed.verifiedHuman === true && rePassed.state === "verified-human");

// --- 8. Engine integration: human check is a labelled input, not a weight ---
const engineNoCheck = trustEngineFromWallet(sealedHumanity, { walletAgeDays: 120, now: NOW });
const engineWithCheck = trustEngineFromWallet(sealedHumanity, { walletAgeDays: 120, humanCheck: FRESH, now: NOW });
check("engine: dimensions identical with/without human check (no weight invented)", engineNoCheck.reputation.score === engineWithCheck.reputation.score && engineNoCheck.trust.score === engineWithCheck.trust.score && engineNoCheck.sybilResistance.score === engineWithCheck.sybilResistance.score && engineNoCheck.composite === engineWithCheck.composite);
check("engine: human check appears as a label", engineWithCheck.labels.includes("human-check-fresh") && engineNoCheck.labels.includes("human-check-missing"));
check("engine: trust signals name the human check", engineWithCheck.trust.signals.some((s) => s.includes("human check: turnstile — fresh")));
check("engine: verification decision embedded", engineWithCheck.verification.state === "verified-human" && engineWithCheck.verification.verifiedHuman === true);
check("engine: no-check result embeds wallet-linked decision", engineNoCheck.verification.state === "wallet-linked" && engineNoCheck.verification.verifiedHuman === false);
check("engine: wallet-age evidence labels its source", trustEngineFromWallet(sealedHumanity, { walletAgeEvidence: { ageDays: 730, source: "first-tx-lookup-multi-chain", chains: ["ethereum", "polygon"] }, now: NOW }).reputation.signals.some((s) => s.includes("first-tx-lookup-multi-chain")));

// --- 9. Determinism (fixed now) ---
const detA = evaluateVerificationV2(barA);
const detB = evaluateVerificationV2(barA);
check("determinism: same evidence, identical decision", JSON.stringify(detA) === JSON.stringify(detB));
const engDetA = trustEngineFromWallet(sealedHumanity, { walletAgeDays: 120, humanCheck: FRESH, now: NOW });
const engDetB = trustEngineFromWallet(sealedHumanity, { walletAgeDays: 120, humanCheck: FRESH, now: NOW });
check("determinism: engine with evidence identical twice", JSON.stringify(engDetA) === JSON.stringify(engDetB));

// --- 10. Feature flag: decisions OFF by default, shadow separate ---
// CALIBRATION 2026-12-18: the gated path returns ONLY validated,
// non-granting decisions. Bar A met → null (grant-not-enabled);
// bar A not met → the decision. The pure evaluator is unaffected.
delete process.env.SPIRALID_TRUST_V2_DECISIONS;
check("flag default: decisions disabled", trustV2DecisionsEnabled() === false);
check("flag default: gated decision returns null (V1 keeps deciding)", decideVerificationV2(barA) === null);
check("flag default: pure evaluator still works for tests/shadow", evaluateVerificationV2(barA).verifiedHuman === true);
process.env.SPIRALID_TRUST_V2_DECISIONS = "1";
check("flag on: decisions enabled", trustV2DecisionsEnabled() === true);
check("flag on: gated decision is null when bar A is met (grant NOT enabled — caller keeps V1/P1 state)", decideVerificationV2(barA) === null);
const noCheckEvidence = { ...barA, humanCheck: null };
check("flag on: gated decision returns the V2 decision when bar A is NOT met (deny-bar-a)", decideVerificationV2(noCheckEvidence)?.state === "wallet-linked" && decideVerificationV2(noCheckEvidence)?.verifiedHuman === false);
check("flag on: gated decisions never carry confidence high", decideVerificationV2(noCheckEvidence)?.confidence === "medium");
process.env.SPIRALID_TRUST_V2_DECISIONS = "0";
check("flag 0: decisions disabled again", trustV2DecisionsEnabled() === false);
check("flag 0: gated decision returns null", decideVerificationV2(barA) === null);
delete process.env.SPIRALID_TRUST_V2_DECISIONS;

console.log(`\n${passed}/${total} passed, ${total - passed} failed`);
