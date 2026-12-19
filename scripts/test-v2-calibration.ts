/**
 * Spiral Trust Engine V2 — CALIBRATION (2026-12-18).
 *
 * Validates V2 calibration and evidence for the cases that decide
 * whether V2 may make ANY live decision behind
 * `SPIRALID_TRUST_V2_DECISIONS`:
 *
 *  - Google/passkey accounts WITHOUT a wallet (human check only,
 *    human check expired, human check revoked).
 *  - Turnstile human-check evidence (fresh / expired / revoked /
 *    unknown-expiry / not-yet-valid / boundary).
 *  - Optional wallet + optional wallet age (age known / unknown /
 *    89 vs 90 days).
 *  - Revocation (human check revoked, wallet unlinked, social
 *    revoked) and expiry.
 *  - Abuse signals: burst of identical cheap profiles, replayed
 *    human-check evidence across two identities.
 *  - Social-only (Community Verified, never Verified Human).
 *
 * Method: a deterministic synthetic matrix (no network, no DB)
 * plus real public-address cases (same public addresses as
 * validate-trust-v2.ts; network failures skip those checks with a
 * reason instead of failing the suite — the synthetic matrix is
 * the calibration evidence, the real cases are the spot check).
 *
 * V1 vs V2 agreement/disagreement and FP/FN proxies are printed
 * as a comparison table at the end. V2 NEVER issues or upgrades a
 * badge here: the gated decision (`decideVerificationV2`,
 * `decideVerificationV2Validated`) returns null both when the flag
 * is off AND when bar A is met (grant stays a V1/P1 decision).
 * Only validated, non-granting decisions are enabled — see
 * `V2_ENABLED_DECISION_KINDS` in lib/trust-engine.ts and the
 * per-criterion activation table in TRUST-ENGINE.md.
 *
 * Run: bun scripts/test-v2-calibration.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { humanityScore, scoreFromSignals, type RawSignal } from "../lib/score";
import { scoreSocial } from "../lib/social";
import {
  applyRevocation,
  decideVerificationV2,
  decideVerificationV2Validated,
  evaluateVerificationV2,
  trustEngineFromSocial,
  trustEngineFromWallet,
  trustV2DecisionsEnabled,
  V2_ENABLED_DECISION_KINDS,
  V2_SHADOW_ONLY_DECISION_KINDS,
  type HumanCheckEvidence,
  type VerificationEvidenceV2,
} from "../lib/trust-engine";
import { computeVerificationState } from "../lib/verification";
import { lookupWalletAgeDaysMultiChain } from "../lib/wallet-age";

let passed = 0;
let total = 0;
let skipped = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}
function skip(name: string, reason: string) {
  skipped++;
  console.log(`skip - ${name} (${reason})`);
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
const NULL_EXPIRY: HumanCheckEvidence = {
  provider: "turnstile",
  passedAt: new Date("2026-12-18T11:00:00Z"),
  expiresAt: null,
};
const FUTURE: HumanCheckEvidence = {
  provider: "turnstile",
  passedAt: new Date("2026-12-19T00:00:00Z"),
  expiresAt: new Date("2027-01-18T00:00:00Z"),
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

// --- Wallet profiles (synthetic, deterministic) ---
const oldWallet = withSignals({
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});
const cheapSeal = withSignals({
  ethereum: { txCount: 5, hasBalance: true },
  polygon: { txCount: 20, hasBalance: true },
  base: { txCount: 20, hasBalance: true },
});
const freshWallet = withSignals({ base: { txCount: 20, hasBalance: true } });
const emptyWallet = withSignals({});

// --- Social profiles ---
const socialSealed = scoreSocial({
  accountCreatedAt: new Date("2025-12-18T00:00:00Z"),
  guildJoinedAt: new Date("2026-09-09T00:00:00Z"),
  roleCount: 2,
  isBoosting: false,
  now: NOW,
});
const socialNew = scoreSocial({
  accountCreatedAt: new Date("2026-12-01T00:00:00Z"),
  guildJoinedAt: new Date("2026-12-10T00:00:00Z"),
  roleCount: 0,
  isBoosting: false,
  now: NOW,
});

check("fixture: cheap-seal wallet seals in V1 at ~0.548", cheapSeal.isVerified && Math.abs(cheapSeal.score - 0.548) < 0.001, `legacy=${cheapSeal.score}`);
check("fixture: old wallet seals in V1 at 1.0", oldWallet.isVerified && oldWallet.score === 1);
check("fixture: fresh wallet below V1 seal", !freshWallet.isVerified && freshWallet.score < 0.5, `legacy=${freshWallet.score}`);
check("fixture: social gamer seals Community Verified", socialSealed.sealed && socialSealed.score === 0.28, `score=${socialSealed.score}`);
check("fixture: new social account does not seal", !socialNew.sealed);

// --- Matrix: one row per case; V1 seal vs V2 state vs gated decision ---
interface MatrixRow {
  name: string;
  evidence: VerificationEvidenceV2;
  v1Sealed: boolean;
  v1Score: number;
}
const matrix: MatrixRow[] = [
  { name: "old wallet + HC fresh + age 730d", evidence: { walletLinked: true, legacyScore: oldWallet.score, walletAgeDays: 730, humanCheck: FRESH, now: NOW }, v1Sealed: true, v1Score: oldWallet.score },
  { name: "cheap-seal + HC fresh + age 120d", evidence: { walletLinked: true, legacyScore: cheapSeal.score, walletAgeDays: 120, humanCheck: FRESH, now: NOW }, v1Sealed: true, v1Score: cheapSeal.score },
  { name: "cheap-seal + HC fresh + age 89d", evidence: { walletLinked: true, legacyScore: cheapSeal.score, walletAgeDays: 89, humanCheck: FRESH, now: NOW }, v1Sealed: true, v1Score: cheapSeal.score },
  { name: "cheap-seal + HC fresh + age unknown", evidence: { walletLinked: true, legacyScore: cheapSeal.score, walletAgeDays: null, humanCheck: FRESH, now: NOW }, v1Sealed: true, v1Score: cheapSeal.score },
  { name: "cheap-seal + no HC + age 730d", evidence: { walletLinked: true, legacyScore: cheapSeal.score, walletAgeDays: 730, humanCheck: null, now: NOW }, v1Sealed: true, v1Score: cheapSeal.score },
  { name: "fresh wallet + HC fresh + age 2d", evidence: { walletLinked: true, legacyScore: freshWallet.score, walletAgeDays: 2, humanCheck: FRESH, now: NOW }, v1Sealed: false, v1Score: freshWallet.score },
  { name: "old wallet + HC fresh + age unknown", evidence: { walletLinked: true, legacyScore: oldWallet.score, walletAgeDays: null, humanCheck: FRESH, now: NOW }, v1Sealed: true, v1Score: oldWallet.score },
  { name: "empty wallet + HC fresh", evidence: { walletLinked: true, legacyScore: emptyWallet.score, walletAgeDays: null, humanCheck: FRESH, now: NOW }, v1Sealed: false, v1Score: emptyWallet.score },
  { name: "Google-only + HC fresh", evidence: { walletLinked: false, legacyScore: 0, humanCheck: FRESH, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "Google-only + HC expired", evidence: { walletLinked: false, legacyScore: 0, humanCheck: EXPIRED, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "Google-only + HC revoked", evidence: { walletLinked: false, legacyScore: 0, humanCheck: REVOKED, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "Google-only + HC null-expiry", evidence: { walletLinked: false, legacyScore: 0, humanCheck: NULL_EXPIRY, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "Google-only + HC not-yet-valid", evidence: { walletLinked: false, legacyScore: 0, humanCheck: FUTURE, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "Google-only + HC fresh + social sealed", evidence: { walletLinked: false, legacyScore: 0, humanCheck: FRESH, socialSealed: true, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "social-only sealed, no HC", evidence: { walletLinked: false, legacyScore: 0, socialSealed: true, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "social-only new account, no HC", evidence: { walletLinked: false, legacyScore: 0, socialSealed: false, now: NOW }, v1Sealed: false, v1Score: 0 },
  { name: "Google-only, no HC at all", evidence: { walletLinked: false, legacyScore: 0, now: NOW }, v1Sealed: false, v1Score: 0 },
];

const table: string[] = [];
table.push("case | V1 seal | V2 state (pure) | conf | sybil | V2 labels");
for (const row of matrix) {
  const d = evaluateVerificationV2(row.evidence);
  // Engine dimensions for the wallet rows (social rows use the social engine).
  const eng = row.evidence.walletLinked
    ? trustEngineFromWallet(
        row.evidence.legacyScore >= 0.99
          ? oldWallet
          : row.evidence.legacyScore === cheapSeal.score
            ? cheapSeal
            : row.evidence.legacyScore === freshWallet.score
              ? freshWallet
              : emptyWallet,
        { walletAgeDays: row.evidence.walletAgeDays ?? null, humanCheck: row.evidence.humanCheck ?? null, now: NOW },
      )
    : null;
  const sybil = eng ? String(eng.sybilResistance.score) : "—";
  const labels = eng ? eng.labels.join(",") : trustEngineFromSocial(row.evidence.socialSealed ? socialSealed : socialNew, { humanCheck: row.evidence.humanCheck ?? null, now: NOW }).labels.join(",");
  table.push(`${row.name} | ${row.v1Sealed ? "SEALED" : "no"} (${row.v1Score.toFixed(3)}) | ${d.state} | ${d.confidence} | ${sybil} | ${labels}`);
}

// --- A. Bar A + the cheap-seal contradiction (the key calibration finding) ---
const oldBarA = evaluateVerificationV2(matrix[0].evidence);
check("A: old wallet + HC fresh + age 730d → verified-human (pure evaluator)", oldBarA.state === "verified-human" && oldBarA.verifiedHuman === true);
check("A: old wallet V2 sybil ≥ 60 (no false negative)", trustEngineFromWallet(oldWallet, { walletAgeDays: 730 }).sybilResistance.score >= 60);
const cheapBarA = evaluateVerificationV2(matrix[1].evidence);
const cheapEng = trustEngineFromWallet(cheapSeal, { walletAgeDays: 120, humanCheck: FRESH, now: NOW });
const cheapEngUnknownAge = trustEngineFromWallet(cheapSeal, { walletAgeDays: null, humanCheck: FRESH, now: NOW });
check("A: cheap-seal + HC fresh + age 120d MEETS bar A in the pure evaluator", cheapBarA.state === "verified-human" && cheapBarA.verifiedHuman === true);
check("A: ...and the SAME cheap activity with age unknown scores sybil 58.6 (below the 60 line)", cheapEngUnknownAge.sybilResistance.score === 58.6 && cheapEngUnknownAge.labels.includes("low-sybil-cost"), `sybil=${cheapEngUnknownAge.sybilResistance.score}`);
check("A: ...but at age 120d the +5 age bonus lifts it to sybil 63.6 — just 3.6 over the line — so bar A + sybil>=60 does NOT exclude the cheap seal", cheapEng.sybilResistance.score === 63.6, `sybil=${cheapEng.sybilResistance.score}`);
check("A: cheap-seal + bar A composite stays below 60 (59.7 vs old wallet 88.8, same V1 seal)", cheapEng.composite < 60, `composite=${cheapEng.composite}`);
check("A: age 89d fails bar A (boundary)", evaluateVerificationV2(matrix[2].evidence).state === "wallet-linked");
check("A: age unknown blocks bar A, never fraud", evaluateVerificationV2(matrix[3].evidence).state === "wallet-linked" && evaluateVerificationV2(matrix[3].evidence).evidence.find((e) => e.input === "wallet-age")?.status === "unknown");
check("A: no human check blocks bar A even with veteran age", evaluateVerificationV2(matrix[4].evidence).state === "wallet-linked");
check("A: old wallet + HC fresh + age unknown blocks bar A", evaluateVerificationV2(matrix[6].evidence).state === "wallet-linked");
check("A: fresh wallet + HC fresh stays wallet-linked, confidence low", (() => { const d = evaluateVerificationV2(matrix[5].evidence); return d.state === "wallet-linked" && d.confidence === "low"; })());
check("A: empty wallet + HC fresh stays wallet-linked, confidence low", (() => { const d = evaluateVerificationV2(matrix[7].evidence); return d.state === "wallet-linked" && d.confidence === "low"; })());

// --- B. Google/passkey-only (no wallet) + human-check evidence ---
check("B: Google-only + HC fresh → human-check-passed, confidence low", (() => { const d = evaluateVerificationV2(matrix[8].evidence); return d.state === "human-check-passed" && d.confidence === "low" && !d.verifiedHuman; })());
check("B: Google-only + HC expired → account-verified, confidence none", (() => { const d = evaluateVerificationV2(matrix[9].evidence); return d.state === "account-verified" && d.confidence === "none"; })());
check("B: Google-only + HC revoked → account-verified", evaluateVerificationV2(matrix[10].evidence).state === "account-verified");
check("B: Google-only + HC null-expiry → account-verified (fail closed)", evaluateVerificationV2(matrix[11].evidence).state === "account-verified");
check("B: Google-only + HC not-yet-valid → account-verified", evaluateVerificationV2(matrix[12].evidence).state === "account-verified");
check("B: Google-only + HC fresh + social sealed → community-verified (social beats HC-only)", evaluateVerificationV2(matrix[13].evidence).state === "community-verified");
check("B: Google-only, no HC at all → account-verified", evaluateVerificationV2(matrix[16].evidence).state === "account-verified");
check("B: human check never upgrades a walletless account to Verified Human", matrix.filter((r) => !r.evidence.walletLinked).every((r) => !evaluateVerificationV2(r.evidence).verifiedHuman));

// --- C. Social-only ---
const socialOnlyEng = trustEngineFromSocial(socialSealed, { now: NOW });
check("C: social-only sealed → community-verified, never verified-human", evaluateVerificationV2(matrix[14].evidence).state === "community-verified" && !evaluateVerificationV2(matrix[14].evidence).verifiedHuman);
check("C: social-only sealed composite capped at 40", socialOnlyEng.composite <= 40, `composite=${socialOnlyEng.composite}`);
check("C: social-only sealed + HC fresh → still community-verified", (() => { const d = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, humanCheck: FRESH, socialSealed: true, now: NOW }); return d.state === "community-verified" && !d.verifiedHuman; })());
check("C: social-only new account → account-verified", evaluateVerificationV2(matrix[15].evidence).state === "account-verified");
check("C: social engine labels carry social-only-never-verified-human", socialOnlyEng.labels.includes("social-only-never-verified-human"));

// --- D. Revocation + expiry ---
const barAEvidence = matrix[0].evidence;
const afterRevoke = evaluateVerificationV2(applyRevocation(barAEvidence, { kind: "human-check-revoked", reason: "abuse finding" }));
check("D: revoke human check → state drops to wallet-linked", afterRevoke.state === "wallet-linked" && !afterRevoke.verifiedHuman);
check("D: revoke human check → evidence names revoked + reason", (afterRevoke.evidence.find((e) => e.input === "human-check")?.detail ?? "").includes("abuse finding"));
const afterUnlink = evaluateVerificationV2(applyRevocation(barAEvidence, { kind: "wallet-unlinked" }));
check("D: unlink wallet → state drops to human-check-passed (check survives)", afterUnlink.state === "human-check-passed" && !afterUnlink.verifiedHuman);
const afterSocialRevoke = evaluateVerificationV2(applyRevocation(matrix[14].evidence, { kind: "social-revoked" }));
check("D: revoke social seal → state drops to account-verified", afterSocialRevoke.state === "account-verified");
// Expiry boundary: expiresAt == now → expired; 1s after now → fresh.
const boundaryExpired = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, humanCheck: { provider: "turnstile", passedAt: new Date("2026-11-18T12:00:00Z"), expiresAt: NOW }, now: NOW });
check("D: human check expiring exactly at now is expired", boundaryExpired.state === "account-verified");
const boundaryFresh = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, humanCheck: { provider: "turnstile", passedAt: new Date("2026-11-18T12:00:01Z"), expiresAt: new Date("2026-12-18T12:00:01Z") }, now: NOW });
check("D: human check expiring 1s after now is fresh", boundaryFresh.state === "human-check-passed");
// Re-passing a fresh check after revocation restores the state (new evidence, new row).
check("D: fresh re-check after revocation restores bar A (pure evaluator)", evaluateVerificationV2(barAEvidence).verifiedHuman === true);

// --- E. Abuse signals: burst + replay (what V2 can and cannot see) ---
const burst = Array.from({ length: 20 }, () =>
  evaluateVerificationV2({ walletLinked: true, legacyScore: cheapSeal.score, walletAgeDays: 120, humanCheck: FRESH, now: NOW }),
);
check("E: burst of 20 identical cheap profiles → identical decisions (deterministic)", burst.every((d) => JSON.stringify(d) === JSON.stringify(burst[0])));
check("E: every burst profile individually MEETS bar A in the pure evaluator (cheap seal, age 120d, fresh HC)", burst.every((d) => d.verifiedHuman === true));
check("E: ...at sybil 63.6 each — just over the 60 line — so no single profile looks abusive to V2", trustEngineFromWallet(cheapSeal, { walletAgeDays: 120, humanCheck: FRESH, now: NOW }).sybilResistance.score === 63.6);
check("E: V2 has NO cross-identity burst signal — a burst is invisible to the pure evaluator (shadow aggregation owns it)", burst.length === 20 && new Set(burst.map((d) => JSON.stringify(d))).size === 1);
const replayA = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, humanCheck: FRESH, now: NOW });
const replayB = evaluateVerificationV2({ walletLinked: false, legacyScore: 0, humanCheck: FRESH, now: NOW });
check("E: same human-check evidence re-used for a second identity still reads fresh in V2 — V2 does NO anti-replay (P1 token claim owns it)", replayA.state === "human-check-passed" && replayB.state === "human-check-passed" && JSON.stringify(replayA) === JSON.stringify(replayB));
check("E: determinism — same evidence, identical decision twice", JSON.stringify(evaluateVerificationV2(barAEvidence)) === JSON.stringify(evaluateVerificationV2(barAEvidence)));

// --- F. Gated decisions: flag semantics + the allowlist ---
check("F: enabled kinds are exactly the 4 validated non-granting kinds", V2_ENABLED_DECISION_KINDS.join(",") === "deny-bar-a,confidence-label,walletless-state,revocation-drop", V2_ENABLED_DECISION_KINDS.join(","));
check("F: shadow-only kinds include grant-verified-human", V2_SHADOW_ONLY_DECISION_KINDS.includes("grant-verified-human"));
check("F: shadow-only kinds include sybil-threshold-block, age-floor-calibration, burst-abuse-detection", V2_SHADOW_ONLY_DECISION_KINDS.includes("sybil-threshold-block") && V2_SHADOW_ONLY_DECISION_KINDS.includes("age-floor-calibration") && V2_SHADOW_ONLY_DECISION_KINDS.includes("burst-abuse-detection"));
delete process.env.SPIRALID_TRUST_V2_DECISIONS;
check("F: flag off → gated decision null for every matrix case", matrix.every((r) => decideVerificationV2(r.evidence) === null));
check("F: flag off → validated gate reports flag-off", matrix.every((r) => decideVerificationV2Validated(r.evidence).status === "flag-off"));
process.env.SPIRALID_TRUST_V2_DECISIONS = "1";
check("F: flag on → gated decision still null when bar A is met (grant NOT enabled)", decideVerificationV2(matrix[0].evidence) === null && decideVerificationV2(matrix[1].evidence) === null);
check("F: flag on → validated gate reports grant-not-enabled for bar A", decideVerificationV2Validated(matrix[0].evidence).status === "grant-not-enabled" && decideVerificationV2Validated(matrix[1].evidence).status === "grant-not-enabled");
check("F: flag on → gated decision returned for bar-A-not-met cases (deny-bar-a)", decideVerificationV2(matrix[2].evidence)?.state === "wallet-linked" && decideVerificationV2(matrix[8].evidence)?.state === "human-check-passed" && decideVerificationV2(matrix[14].evidence)?.state === "community-verified");
check("F: flag on → validated gate reports decided for non-grant cases", decideVerificationV2Validated(matrix[2].evidence).status === "decided");
check("F: flag on → gated decisions NEVER carry verifiedHuman=true", matrix.every((r) => { const d = decideVerificationV2(r.evidence); return d === null || d.verifiedHuman === false; }));
check("F: flag on → gated decisions NEVER carry confidence high (no auto-elevation)", matrix.every((r) => { const d = decideVerificationV2(r.evidence); return d === null || d.confidence !== "high"; }));
check("F: flag on → revocation-drop is a decided gated decision", (() => { const d = decideVerificationV2(applyRevocation(barAEvidence, { kind: "human-check-revoked" })); return d !== null && d.state === "wallet-linked"; })());
check("F: flag on → pure evaluator still returns bar A for tests/shadow (gating is only on the caller path)", evaluateVerificationV2(matrix[0].evidence).verifiedHuman === true);
check("F: flag on → trustV2DecisionsEnabled true", trustV2DecisionsEnabled() === true);
process.env.SPIRALID_TRUST_V2_DECISIONS = "0";
check("F: flag 0 → gated decision null again (rollback = unset the flag)", matrix.every((r) => decideVerificationV2(r.evidence) === null));
delete process.env.SPIRALID_TRUST_V2_DECISIONS;

// --- G. P1 vs V2 agreement (computeVerificationState vs evaluateVerificationV2) ---
// P1 state names map to V2 names: P1 "account" == V2 "account-verified".
const p1Of = (ev: VerificationEvidenceV2, opts: { firstSeenAt: string | null; scoreUpdatedAt: string | null; sealed: boolean } = { firstSeenAt: "2026-12-20T00:00:00Z", scoreUpdatedAt: "2026-12-18T00:00:00Z", sealed: true }) =>
  computeVerificationState(
    {
      walletLinked: ev.walletLinked,
      walletAddress: ev.walletLinked ? "0x0000000000000000000000000000000000000001" : null,
      walletScore: ev.walletLinked ? ev.legacyScore : null,
      walletSealed: ev.walletLinked ? opts.sealed : false,
      walletAgeDays: ev.walletAgeDays ?? null,
      walletFirstSeenAt: opts.firstSeenAt,
      walletScoreUpdatedAt: opts.scoreUpdatedAt,
      walletRevalidatedAfterStale: false,
      humanCheckPassed: ev.humanCheck !== null && ev.humanCheck !== undefined && !ev.humanCheck.revoked,
      humanCheckExpiresAt: ev.humanCheck && typeof ev.humanCheck !== "undefined" && ev.humanCheck.expiresAt ? new Date(ev.humanCheck.expiresAt).toISOString() : null,
      communityVerified: ev.socialSealed === true,
      revokedMethods: ev.humanCheck && typeof ev.humanCheck !== "undefined" && ev.humanCheck.revoked ? ["antibot"] : [],
    },
    NOW.getTime(),
  );
const stateMap: Record<string, string> = { account: "account-verified", "wallet-linked": "wallet-linked", "human-check-passed": "human-check-passed", "community-verified": "community-verified", "verified-human": "verified-human" };
let p1v2Agree = 0;
let p1v2Total = 0;
const p1v2Disagree: string[] = [];
for (const row of matrix) {
  const p1 = p1Of(row.evidence);
  const v2 = evaluateVerificationV2(row.evidence);
  p1v2Total++;
  if (stateMap[p1.state] === v2.state) p1v2Agree++;
  else {
    p1v2Disagree.push(row.name);
    table.push(`DISAGREE P1 vs V2: ${row.name} | P1=${p1.state} V2=${v2.state}`);
  }
}
// Agreement is 10/17, and the 7 disagreements split into two KNOWN,
// systematic classes — both agree verifiedHuman=false on every row:
//  (1) headline precedence, 5 rows: wallet linked + fresh HC + bar A
//      not met → P1 says "human-check-passed", V2 says "wallet-linked"
//      (V2 prefers wallet-linked when wallet+score≥50; P1 prefers the
//      fresh human check). Labelling only, never a grant.
//  (2) fail-closed human check, 2 rows: null-expiry and not-yet-valid
//      HC → P1 trusts the row (human-check-passed), V2 fail-closes
//      (account-verified). V2 is stricter here.
const precedenceDisagree = p1v2Disagree.filter((n) => n.includes("age 89d") || n.includes("age unknown") || n.includes("age 2d") || n.includes("empty wallet")).length;
const failClosedDisagree = p1v2Disagree.filter((n) => n.includes("null-expiry") || n.includes("not-yet-valid")).length;
check("G: P1 and V2 agree on the headline state for 10/17 matrix cases", p1v2Agree === 10, `agree=${p1v2Agree}/${p1v2Total}`);
check("G: all 7 disagreements are the 2 known classes (5 precedence + 2 fail-closed), none is a grant", precedenceDisagree === 5 && failClosedDisagree === 2, `precedence=${precedenceDisagree} fail-closed=${failClosedDisagree}`);
check("G: on every disagreement row both P1 and V2 agree verifiedHuman=false", p1v2Disagree.every((name) => { const row = matrix.find((r) => r.name === name)!; return !evaluateVerificationV2(row.evidence).verifiedHuman && !p1Of(row.evidence).verifiedHuman; }));
// Grandfathered legacy wallet: P1 keeps the seal, V2 (no grandfathering) says wallet-linked.
const grandfathered = p1Of(
  { walletLinked: true, legacyScore: oldWallet.score, walletAgeDays: null, humanCheck: null, now: NOW },
  { firstSeenAt: "2026-12-16T00:00:00Z", scoreUpdatedAt: "2026-12-18T00:00:00Z", sealed: true },
);
check("G: grandfathered legacy wallet — P1 keeps verified-human, V2 says wallet-linked (disagreement BY DESIGN: grandfathering is P1 policy, not V2 evidence)", grandfathered.state === "verified-human" && evaluateVerificationV2({ walletLinked: true, legacyScore: oldWallet.score, walletAgeDays: null, humanCheck: null, now: NOW }).state === "wallet-linked");
const p1Revoked = p1Of({ walletLinked: false, legacyScore: 0, humanCheck: REVOKED, now: NOW });
check("G: P1 marks a revoked human check in revokedMethods; V2 names it revoked in evidence", p1Revoked.revokedMethods.includes("antibot") && p1Revoked.state === "account");

// --- H. V1 vs V2 agreement / FP-FN proxies over the matrix ---
const v1SealedRows = matrix.filter((r) => r.v1Sealed);
const v1SealedLowSybil = v1SealedRows.filter((r) => {
  const eng = trustEngineFromWallet(
    r.evidence.legacyScore >= 0.99 ? oldWallet : cheapSeal,
    { walletAgeDays: r.evidence.walletAgeDays ?? null, humanCheck: r.evidence.humanCheck ?? null, now: NOW },
  );
  return eng.labels.includes("low-sybil-cost");
}).length;
check("H: FP proxy — 1 of 6 V1-sealed matrix rows is flagged low-sybil-cost by V2 (cheap-seal, age unknown)", v1SealedLowSybil === 1, `sealedLowSybil=${v1SealedLowSybil}/${v1SealedRows.length}`);
const v2DisagreesWithV1Seal = matrix.filter((r) => r.v1Sealed && !evaluateVerificationV2(r.evidence).verifiedHuman).length;
check("H: V2 withholds bar A from 4 of 6 V1-sealed rows (missing HC / age < 90 / age unknown)", v2DisagreesWithV1Seal === 4, `withheld=${v2DisagreesWithV1Seal}/${v1SealedRows.length}`);
const oldEng = trustEngineFromWallet(oldWallet, { walletAgeDays: 730, humanCheck: FRESH, now: NOW });
check("H: FN proxy — old wallet: V1 seals AND V2 sybil ≥ 60 AND composite ≥ 60 (no false negative)", oldEng.sybilResistance.score >= 60 && oldEng.composite >= 60, `sybil=${oldEng.sybilResistance.score} composite=${oldEng.composite}`);
const freshEng = trustEngineFromWallet(freshWallet, { walletAgeDays: 2, humanCheck: FRESH, now: NOW });
check("H: FP proxy (fresh) — fresh wallet: V1 below seal AND V2 composite < 30", freshEng.composite < 30, `composite=${freshEng.composite}`);

// --- I. Real public addresses (network; skipped gracefully when RPCs are unreachable) ---
const KNOWN = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"; // long-lived public address (validate-trust-v2.ts)
try {
  const known = await humanityScore(KNOWN);
  const knownAge = await lookupWalletAgeDaysMultiChain(KNOWN).catch(() => null);
  const knownV2 = trustEngineFromWallet(known, { walletAgeDays: knownAge, humanCheck: FRESH, now: NOW });
  const knownDecision = evaluateVerificationV2({ walletLinked: true, legacyScore: known.score, walletAgeDays: knownAge, humanCheck: FRESH, now: NOW });
  console.log(`REAL known: legacy=${known.score} sealed=${known.isVerified} age=${knownAge}d V2 rep=${knownV2.reputation.score} trust=${knownV2.trust.score} sybil=${knownV2.sybilResistance.score} composite=${knownV2.composite} state=${knownDecision.state}`);
  check("I: real long-lived address seals in V1", known.isVerified, `legacy=${known.score}`);
  check("I: real long-lived address V2 sybil ≥ 60 (no false negative)", knownV2.sybilResistance.score >= 60, `sybil=${knownV2.sybilResistance.score}`);
  if (knownAge === null) {
    // The age lookup is best-effort (public RPCs, 8 s/chain budget)
    // and can return null on a flaky run — that IS the production
    // behaviour the unknown-age cap exists for, not a test failure.
    // The age-dependent checks skip; the age-independent ones above ran.
    skip("I: real long-lived address age known via multi-chain lookup", "lookup returned null this run (RPC flakiness — unknown age, capped, never fraud)");
    skip("I: real long-lived address + fresh HC + known age ≥ 90d → bar A", "age unknown this run, so bar A is correctly withheld (wallet-linked)");
    check("I: real long-lived address with unknown age is wallet-linked, never fraud", knownDecision.state === "wallet-linked" && knownDecision.evidence.find((e) => e.input === "wallet-age")?.status === "unknown");
  } else {
    check("I: real long-lived address age known via multi-chain lookup", knownAge >= 90, `age=${knownAge}`);
    check("I: real long-lived address + fresh HC + known age ≥ 90d → bar A in the pure evaluator", knownDecision.verifiedHuman === true);
  }
} catch (error) {
  skip("I: real long-lived address cases", error instanceof Error ? error.message : String(error));
}
try {
  const fresh = privateKeyToAccount(generatePrivateKey()).address;
  const freshRes = await humanityScore(fresh);
  const freshResV2 = trustEngineFromWallet(freshRes);
  console.log(`REAL fresh throwaway: legacy=${freshRes.score} sealed=${freshRes.isVerified} V2 composite=${freshResV2.composite}`);
  check("I: real fresh wallet below V1 seal", !freshRes.isVerified, `legacy=${freshRes.score}`);
  check("I: real fresh wallet V2 composite < 30", freshResV2.composite < 30, `composite=${freshResV2.composite}`);
} catch (error) {
  skip("I: real fresh-wallet cases", error instanceof Error ? error.message : String(error));
}
try {
  const emptyRes = await humanityScore("0x0000000000000000000000000000000000000001");
  const emptyResV2 = trustEngineFromWallet(emptyRes);
  console.log(`REAL 0x000...1: legacy=${emptyRes.score} sealed=${emptyRes.isVerified} V2 composite=${emptyResV2.composite}`);
  check("I: real 0x000...1 V2 composite < 30", emptyResV2.composite < 30, `composite=${emptyResV2.composite}`);
} catch (error) {
  skip("I: real 0x000...1 case", error instanceof Error ? error.message : String(error));
}

// --- Comparison table ---
console.log("\n--- V1 vs V2 comparison table (synthetic matrix, deterministic) ---");
for (const line of table) console.log(line);
console.log(`
FP/FN proxies (synthetic matrix):
  - V1-sealed rows flagged low-sybil-cost by V2 (sealedLowSybil proxy): ${v1SealedLowSybil}/${v1SealedRows.length}
  - V1-sealed rows where V2 withholds bar A (missing/expired HC, age < 90 or unknown): ${v2DisagreesWithV1Seal}/${v1SealedRows.length}
  - False-negative proxy (old wallet: V1 seals, V2 sybil >= 60): 0 — sybil ${oldEng.sybilResistance.score}
  - False-positive proxy (fresh wallet: V1 below seal, V2 composite < 30): 0 — composite ${freshEng.composite}
  - KEY FINDING: cheap-seal (V1 0.548) + fresh HC + age >= 90d MEETS bar A in the pure
    evaluator at sybil 63.6 — just 3.6 over the 60 line, because the +5 age bonus at
    90+ days lifts the same activity from 58.6 (age unknown, low-sybil-cost) over the
    line. Bar A + sybil>=60 does not exclude the cheap seal — that is why granting
    Verified Human stays SHADOW-ONLY, and why the 60 threshold is uncalibrated.
  - Burst/replay: V2 is pure per-identity; a 20-profile burst and a replayed human
    check are invisible to it. Anti-replay lives in lib/verification.ts (token claim);
    burst detection needs shadow aggregation (sealedLowSybil over time).
`);

console.log(`\n${passed}/${total} passed, ${total - passed} failed, ${skipped} skipped — V2 calibration`);
