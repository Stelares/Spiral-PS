/**
 * Trust Engine V2 — parallel validation on REAL representative data.
 *
 * Runs V1 (lib/score.ts) and V2 (lib/trust-engine.ts) side by side.
 * V2 NEVER changes a seal, an API answer, a Discord grant or any
 * user decision — this script only prints a comparison. No private
 * user data: only public addresses already used in test-score.ts
 * (a long-lived public address, a fresh throwaway wallet, the
 * zero-ish address) plus synthetic signal cases from the unit tests.
 *
 * Acceptance criteria (all must pass for activation to be considered):
 *  A1 Determinism: V2 output is byte-identical across two runs.
 *  A2 Legacy untouched: V1 score/seal identical with and without V2.
 *  A3 Cheap-seal case (V1 0.548, ~5 ETH + 20 Polygon + 20 Base)
 *     is flagged by V2 as low-sybil-cost (sybil < 60).
 *  A4 Long-lived real wallet: V1 seal AND V2 sybil >= 60 (no false
 *     negative on a genuine high-history wallet).
 *  A5 Fresh/empty wallet: V1 below seal AND V2 composite < 30
 *     (no false positive on no-history wallets).
 *  A6 Unknown wallet age caps reputation/sybil at 85, never fraud.
 *  A7 Social: sealed social never maps to Verified Human, composite
 *     capped at 40.
 *  A8 V2 is not imported by any live decision path (checked by grep
 *     in the run notes, not in this script — see TRUST-ENGINE.md).
 *
 * Run: bun scripts/validate-trust-v2.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { humanityScore, scoreFromSignals, type RawSignal } from "../lib/score";
import { scoreSocial } from "../lib/social";
import { trustEngineFromSocial, trustEngineFromWallet } from "../lib/trust-engine";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else { failed++; process.exitCode = 1; }
}
const row = (label: string, legacy: number, sealed: boolean, v2: ReturnType<typeof trustEngineFromWallet>) =>
  `${label}: legacy=${legacy.toFixed(3)} sealed=${sealed} | V2 rep=${v2.reputation.score} trust=${v2.trust.score} sybil=${v2.sybilResistance.score} composite=${v2.composite} labels=[${v2.labels.join(", ")}]`;

const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const withSignals = (patch: Record<string, Partial<RawSignal>>) => {
  const raw = structuredClone(empty);
  for (const [id, p] of Object.entries(patch)) Object.assign(raw[id], p);
  return scoreFromSignals(raw);
};

// --- Synthetic cases (deterministic, no network) ---
const cheapSeal = withSignals({
  ethereum: { txCount: 5, hasBalance: true },
  polygon: { txCount: 20, hasBalance: true },
  base: { txCount: 20, hasBalance: true },
});
const cheapV2 = trustEngineFromWallet(cheapSeal);
console.log(row("SYNTH cheap-seal", cheapSeal.score, cheapSeal.isVerified, cheapV2));
check("A3 cheap-seal flagged low-sybil-cost", cheapV2.sybilResistance.score < 60 && cheapV2.labels.includes("low-sybil-cost"), `sybil=${cheapV2.sybilResistance.score}`);
check("A3 cheap-seal still seals in V1 (V2 does not change it)", cheapSeal.isVerified === true);

const multi = withSignals({
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});
const multiV2 = trustEngineFromWallet(multi);
console.log(row("SYNTH multi-network", multi.score, multi.isVerified, multiV2));
check("synthetic multi-network V2 sybil high", multiV2.sybilResistance.score >= 60, `sybil=${multiV2.sybilResistance.score}`);

// A1 determinism (synthetic + social)
const again = trustEngineFromWallet(cheapSeal);
check("A1 determinism (cheap-seal V2 identical twice)", JSON.stringify(again) === JSON.stringify(cheapV2));

// --- Real data (public RPCs, same addresses as test-score.ts) ---
const KNOWN = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"; // long-lived public address
const known = await humanityScore(KNOWN);
const knownV2 = trustEngineFromWallet(known);
console.log(row("REAL long-lived public address", known.score, known.isVerified, knownV2));
check("A4 long-lived real wallet seals in V1", known.isVerified, `legacy=${known.score}`);
check("A4 long-lived real wallet V2 sybil >= 60", knownV2.sybilResistance.score >= 60, `sybil=${knownV2.sybilResistance.score}`);
check("A4 long-lived real wallet V2 composite >= 60", knownV2.composite >= 60, `composite=${knownV2.composite}`);

const fresh = privateKeyToAccount(generatePrivateKey()).address;
const freshRes = await humanityScore(fresh);
const freshV2 = trustEngineFromWallet(freshRes);
console.log(row("REAL fresh throwaway wallet", freshRes.score, freshRes.isVerified, freshV2));
check("A5 fresh wallet below V1 seal", !freshRes.isVerified, `legacy=${freshRes.score}`);
check("A5 fresh wallet V2 composite < 30", freshV2.composite < 30, `composite=${freshV2.composite}`);

const emptyRes = await humanityScore("0x0000000000000000000000000000000000000001");
const emptyV2 = trustEngineFromWallet(emptyRes);
console.log(row("REAL empty address", emptyRes.score, emptyRes.isVerified, emptyV2));
// NOTE: 0x000...1 is NOT truly empty on-chain — it has a few txs
// somewhere (legacy 0.067), so V2 composite 10.8 is honest, not a
// false positive. A truly empty synthetic wallet scores composite 0
// (see test-trust-engine.ts). The criterion is therefore < 30.
check("A5 empty address V2 composite < 30", emptyV2.composite < 30, `composite=${emptyV2.composite}`);

// A2 legacy untouched: V2 is pure, recompute V1 and compare
const knownAgain = await humanityScore(KNOWN);
check("A2 legacy score unchanged after V2 runs", knownAgain.score === known.score && knownAgain.isVerified === known.isVerified);

// A6 unknown age caps at 85 (known wallet, age unknown — the only mode available today)
check("A6 unknown age caps reputation at 85", knownV2.reputation.score <= 85, `rep=${knownV2.reputation.score}`);
check("A6 unknown age caps sybil at 85", knownV2.sybilResistance.score <= 85, `sybil=${knownV2.sybilResistance.score}`);
check("A6 unknown age labelled, not fraud", knownV2.labels.includes("wallet-age-unknown"));

// Same activity, known veteran age (2y) vs unknown: V2 moves, V1 does not
const withAge = trustEngineFromWallet(known, { walletAgeDays: 730 });
console.log(row("REAL long-lived + veteran age 730d", known.score, known.isVerified, withAge));
check("A6 veteran age lifts V2 vs unknown age", withAge.composite >= knownV2.composite, `${knownV2.composite} -> ${withAge.composite}`);
check("A6 veteran age does NOT change legacy", withAge.legacyScore === known.score);

// A7 social
const now = new Date("2026-12-18T00:00:00Z");
const social = scoreSocial({
  accountCreatedAt: new Date("2025-12-18T00:00:00Z"),
  guildJoinedAt: new Date("2026-09-09T00:00:00Z"),
  roleCount: 2,
  isBoosting: false,
  now,
});
const socialV2 = trustEngineFromSocial(social);
console.log(`SOCIAL sealed gamer: legacy=${social.score} sealed=${social.sealed} | V2 composite=${socialV2.composite} labels=[${socialV2.labels.join(", ")}]`);
check("A7 social sealed, never Verified Human", socialV2.legacyVerifiedHuman === false && socialV2.legacyCommunityVerified === true);
check("A7 social composite capped at 40", socialV2.composite <= 40, `composite=${socialV2.composite}`);

console.log(`\n${passed} passed, ${failed} failed — V2 validation (parallel only, nothing activated)`);
