/**
 * Spiral Trust Engine v2 — pure unit tests, no network, no DB.
 * Verifies: legacy score is never changed, dimensions split as
 * designed, single-network farming scores low on sybil resistance,
 * social never maps to Verified Human, partial reads cap trust,
 * wallet age (optional, first-tx source) feeds reputation + sybil
 * in tiers while unknown age caps without ever meaning fraud,
 * and the engine is deterministic with a versioned formula.
 * Run: bun scripts/test-trust-engine.ts
 */
import { scoreFromSignals, type RawSignal } from "../lib/score";
import { scoreSocial } from "../lib/social";
import {
  TRUST_ENGINE_VERSION,
  TRUST_ENGINE_WEIGHTS,
  trustEngineFromSocial,
  trustEngineFromWallet,
  trustEngineFromWalletWithAge,
  walletAgeTier,
} from "../lib/trust-engine";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const empty: Record<string, RawSignal> = {};
for (const id of ["ethereum", "polygon", "base", "arbitrum", "optimism", "polygon-amoy"]) {
  empty[id] = { txCount: 0, hasBalance: false };
}
const withSignals = (patch: Record<string, Partial<RawSignal>>) => {
  const raw = structuredClone(empty);
  for (const [id, p] of Object.entries(patch)) Object.assign(raw[id], p);
  return scoreFromSignals(raw);
};

// 0. Empty wallet: trust is 0 — a complete read of nothing is no evidence.
const emptyTrust = trustEngineFromWallet(withSignals({}));
check("empty wallet trust is 0", emptyTrust.trust.score === 0, `trust=${emptyTrust.trust.score}`);

// 1. Legacy is preserved exactly.
const eth = withSignals({ ethereum: { txCount: 60, hasBalance: true } });
const te = trustEngineFromWallet(eth);
check("legacy score preserved", te.legacyScore === eth.score, `legacy=${te.legacyScore}`);
check("legacy seal preserved", te.legacyVerifiedHuman === eth.isVerified);

// 2. Empty wallet: all dimensions 0/low, composite low.
const emptyRes = trustEngineFromWallet(withSignals({}));
check("empty wallet composite low", emptyRes.composite < 10, `composite=${emptyRes.composite}`);
check("empty wallet not verified", !emptyRes.legacyVerifiedHuman);

// 3. Single L2 farmed hard: legacy below seal AND sybil low.
const oneL2 = trustEngineFromWallet(withSignals({ base: { txCount: 500, hasBalance: true } }));
check("single-L2 sybil resistance low", oneL2.sybilResistance.score < 40, `sybil=${oneL2.sybilResistance.score}`);
check("single-L2 not verified", !oneL2.legacyVerifiedHuman);

// 4. Multi-network history: sybil high, reputation high.
const multi = trustEngineFromWallet(
  withSignals({
    ethereum: { txCount: 40, hasBalance: true },
    polygon: { txCount: 30, hasBalance: true },
    base: { txCount: 30, hasBalance: true },
    arbitrum: { txCount: 20, hasBalance: true },
  }),
);
check("multi-network sybil high", multi.sybilResistance.score >= 60, `sybil=${multi.sybilResistance.score}`);
check("multi-network reputation high", multi.reputation.score >= 60, `rep=${multi.reputation.score}`);
check("multi-network verified", multi.legacyVerifiedHuman);

// 5. Partial read caps trust.
// Simulate a partial read by marking networks unavailable in the input:
const partialRaw = structuredClone(empty);
partialRaw.ethereum = { txCount: 60, hasBalance: true };
partialRaw.polygon = { txCount: null, hasBalance: null };
const partialHumanity = (await import("../lib/score")).scoreFromSignals(partialRaw);
const tp = trustEngineFromWallet(partialHumanity);
check("partial read flagged", tp.partial === true);
check("partial read trust capped", tp.trust.score < 90, `trust=${tp.trust.score}`);

// 6. Social: sealed gamer, never Verified Human.
const now = new Date("2026-12-18T00:00:00Z");
const social = scoreSocial({
  accountCreatedAt: new Date("2025-12-18T00:00:00Z"),
  guildJoinedAt: new Date("2026-09-09T00:00:00Z"),
  roleCount: 2,
  isBoosting: false,
  now,
});
const ts = trustEngineFromSocial(social);
check("social sealed", ts.legacyCommunityVerified === true, `points=${social.points}`);
check("social never verifiedHuman", ts.legacyVerifiedHuman === false);
check("social legacy capped at 0.40", ts.legacyScore <= 0.4, `legacy=${ts.legacyScore}`);
check("social labels honest", ts.labels.includes("social-only-never-verified-human"));
check("social composite capped at 40", ts.composite <= 40, `composite=${ts.composite}`);

// 7. Social fresh account: no seal, sybil low.
const freshSocial = scoreSocial({
  accountCreatedAt: new Date("2026-12-10T00:00:00Z"),
  guildJoinedAt: new Date("2026-12-15T00:00:00Z"),
  roleCount: 0,
  isBoosting: false,
  now,
});
const tf = trustEngineFromSocial(freshSocial);
check("fresh social no seal", !tf.legacyCommunityVerified);
check("fresh social sybil low", tf.sybilResistance.score < 40, `sybil=${tf.sybilResistance.score}`);

// 8. Composite is a weighted average of the three dimensions.
const w = { reputation: 0.4, trust: 0.3, sybilResistance: 0.3 };
const expected = Math.round((multi.reputation.score * w.reputation + multi.trust.score * w.trust + multi.sybilResistance.score * w.sybilResistance) * 10) / 10;
check("composite is weighted average", Math.abs(multi.composite - expected) < 0.2, `composite=${multi.composite} expected=${expected}`);

// 9. Wallet-age tiers: boundaries are exact, invalid input is unknown.
check("age tier unknown for null", walletAgeTier(null).tier === "unknown" && walletAgeTier(null).unknown);
check("age tier unknown for undefined", walletAgeTier(undefined).tier === "unknown");
check("age tier unknown for negative", walletAgeTier(-5).tier === "unknown");
check("age tier new at 0d", walletAgeTier(0).tier === "new" && walletAgeTier(0).reputationPoints === 0);
check("age tier new at 29d", walletAgeTier(29).tier === "new");
check("age tier established at 30d", walletAgeTier(30).tier === "established" && walletAgeTier(30).reputationPoints === 5);
check("age tier established at 179d", walletAgeTier(179).tier === "established");
check("age tier mature at 180d", walletAgeTier(180).tier === "mature" && walletAgeTier(180).reputationPoints === 10);
check("age tier mature at 364d", walletAgeTier(364).tier === "mature");
check("age tier veteran at 365d", walletAgeTier(365).tier === "veteran" && walletAgeTier(365).reputationPoints === 15);
check("age tier veteran at 730d", walletAgeTier(730).tier === "veteran" && walletAgeTier(730).sybilPoints === 15);

// 10. Determinism + versioning: same input twice = identical output.
const detA = trustEngineFromWalletWithAge(multiHumanityForDeterminism(), 730);
const detB = trustEngineFromWalletWithAge(multiHumanityForDeterminism(), 730);
function multiHumanityForDeterminism() {
  return withSignals({
    ethereum: { txCount: 40, hasBalance: true },
    polygon: { txCount: 30, hasBalance: true },
    base: { txCount: 30, hasBalance: true },
    arbitrum: { txCount: 20, hasBalance: true },
  });
}
check("determinism: same input, identical output", JSON.stringify(detA) === JSON.stringify(detB));
const detC = trustEngineFromWallet(withSignals({}));
const detD = trustEngineFromWallet(withSignals({}));
check("determinism: unknown-age path identical too", JSON.stringify(detC) === JSON.stringify(detD));
check("version constant is trust-engine-v2.1 (balance signal, 2026-12-21)", TRUST_ENGINE_VERSION === "trust-engine-v2.1");
check("result version matches constant", detA.version === TRUST_ENGINE_VERSION && ts.version === TRUST_ENGINE_VERSION);
check("weights sum to 1", Math.abs(TRUST_ENGINE_WEIGHTS.reputation + TRUST_ENGINE_WEIGHTS.trust + TRUST_ENGINE_WEIGHTS.sybilResistance - 1) < 1e-9);

// 11. Fresh wallet (2 days old, 20 Base tx): V2 says new, V1 unchanged.
const freshHumanity = withSignals({ base: { txCount: 20, hasBalance: true } });
const freshWallet = trustEngineFromWalletWithAge(freshHumanity, 2);
check("fresh wallet legacy preserved", freshWallet.legacyScore === freshHumanity.score, `legacy=${freshWallet.legacyScore}`);
check("fresh wallet not verified", !freshWallet.legacyVerifiedHuman);
check("fresh wallet sybil low", freshWallet.sybilResistance.score < 40, `sybil=${freshWallet.sybilResistance.score}`);
check("fresh wallet rep low", freshWallet.reputation.score < 40, `rep=${freshWallet.reputation.score}`);
check("fresh wallet age label new", freshWallet.labels.includes("wallet-age-new"));

// 12. Farmed L2, young age (5 days, 500 Base tx): cheap to fake, V2 exposes it.
const farmedYoung = trustEngineFromWalletWithAge(
  withSignals({ base: { txCount: 500, hasBalance: true } }),
  5,
);
check("farmed young L2 sybil low", farmedYoung.sybilResistance.score < 40, `sybil=${farmedYoung.sybilResistance.score}`);
check("farmed young L2 legacy below seal", !farmedYoung.legacyVerifiedHuman);
check("farmed young L2 legacy non-trivial but sybil tiny", farmedYoung.legacyScore > 0.2 && farmedYoung.sybilResistance.score < 10, `legacy=${farmedYoung.legacyScore} sybil=${farmedYoung.sybilResistance.score}`);

// 13. Bought aged wallet: SAME activity, age unknown vs age 2y.
// V2 must differ (age is real signal); V1 legacy/score must NOT differ.
const boughtHumanity = withSignals({
  ethereum: { txCount: 40, hasBalance: true },
  polygon: { txCount: 30, hasBalance: true },
  base: { txCount: 30, hasBalance: true },
  arbitrum: { txCount: 20, hasBalance: true },
});
const boughtUnknown = trustEngineFromWallet(boughtHumanity);
const boughtAged = trustEngineFromWalletWithAge(boughtHumanity, 730);
check("bought wallet legacy identical either way", boughtUnknown.legacyScore === boughtAged.legacyScore && boughtUnknown.legacyVerifiedHuman === boughtAged.legacyVerifiedHuman, `legacy=${boughtUnknown.legacyScore}`);
check("bought wallet unknown age rep capped at 85", boughtUnknown.reputation.score <= 85, `rep=${boughtUnknown.reputation.score}`);
check("bought wallet aged rep higher than unknown", boughtAged.reputation.score > boughtUnknown.reputation.score, `aged=${boughtAged.reputation.score} unknown=${boughtUnknown.reputation.score}`);
check("bought wallet aged sybil higher than unknown", boughtAged.sybilResistance.score > boughtUnknown.sybilResistance.score, `aged=${boughtAged.sybilResistance.score} unknown=${boughtUnknown.sybilResistance.score}`);
check("bought wallet unknown age labelled, not fraud", boughtUnknown.labels.includes("wallet-age-unknown") && boughtUnknown.reputation.caveats.some((c) => c.includes("not fraud")));
check("bought wallet aged label veteran", boughtAged.labels.includes("wallet-age-veteran"));

// 14. Multi-network real (2y old): V2 agrees with the seal, with high sybil cost.
const multiAged = trustEngineFromWalletWithAge(boughtHumanity, 730);
check("multi-network aged composite high", multiAged.composite >= 85, `composite=${multiAged.composite}`);
check("multi-network aged sybil high", multiAged.sybilResistance.score >= 80, `sybil=${multiAged.sybilResistance.score}`);
check("multi-network aged legacy preserved", multiAged.legacyScore === boughtHumanity.score && multiAged.legacyVerifiedHuman === boughtHumanity.isVerified);

// 15. ADVERSARIAL — V1 seal is cheap: ~5 ETH + 20 Polygon + 20 Base txs.
// V1 seals it; V2 shows sybil below the multi-network bar. Activity is
// NOT humanity/uniqueness — this is the Sybil cost the engine must expose.
const cheapSealHumanity = withSignals({
  ethereum: { txCount: 5, hasBalance: true },
  polygon: { txCount: 20, hasBalance: true },
  base: { txCount: 20, hasBalance: true },
});
const cheapSeal = trustEngineFromWalletWithAge(cheapSealHumanity, 2);
check("cheap V1 seal: legacy DOES seal", cheapSeal.legacyVerifiedHuman === true, `legacy=${cheapSeal.legacyScore}`);
check("cheap V1 seal: V2 sybil below 60", cheapSeal.sybilResistance.score < 60, `sybil=${cheapSeal.sybilResistance.score}`);
check("cheap V1 seal: V2 labels low-sybil-cost", cheapSeal.labels.includes("low-sybil-cost"));

// 16. Testnet-only (50 Amoy tx): no mainnet evidence, V2 near 0.
const testnetHumanity = withSignals({ "polygon-amoy": { txCount: 50, hasBalance: true } });
const testnetOnly = trustEngineFromWallet(testnetHumanity);
check("testnet-only legacy tiny", testnetOnly.legacyScore < 0.1, `legacy=${testnetOnly.legacyScore}`);
check("testnet-only not verified", !testnetOnly.legacyVerifiedHuman);
check("testnet-only sybil near 0", testnetOnly.sybilResistance.score < 10, `sybil=${testnetOnly.sybilResistance.score}`);
check("testnet-only rep near 0", testnetOnly.reputation.score < 10, `rep=${testnetOnly.reputation.score}`);

// 17. Partial read + known age: trust still capped, age still counts, V1 untouched.
const partialAged = trustEngineFromWalletWithAge(partialHumanity, 400);
check("partial+aged flagged partial", partialAged.partial === true);
check("partial+aged trust capped", partialAged.trust.score < 90, `trust=${partialAged.trust.score}`);
check("partial+aged rep gets age bonus", partialAged.reputation.score > 60, `rep=${partialAged.reputation.score}`);
check("partial+aged legacy preserved", partialAged.legacyScore === partialHumanity.score);

// 18. Social path untouched by wallet age: version bumped, caps hold, no age labels.
check("social result version is v2", ts.version === TRUST_ENGINE_VERSION);
check("social has no wallet-age label", !ts.labels.some((l) => l.startsWith("wallet-age-")));
check("social fresh result version is v2", tf.version === TRUST_ENGINE_VERSION);

// 19. V2 decision embedded in the engine result (P3): human check
// and wallet-age evidence are labelled inputs; the result names its
// verification state, and the human check never moves a dimension.
const NOW = new Date("2026-12-18T12:00:00Z");
const FRESH_CHECK = {
  provider: "turnstile",
  passedAt: new Date("2026-12-18T11:00:00Z"),
  expiresAt: new Date("2027-01-17T11:00:00Z"),
};
const engineNoCheck = trustEngineFromWallet(multiHumanityForDeterminism(), { walletAgeDays: 120, now: NOW });
const engineWithCheck = trustEngineFromWallet(multiHumanityForDeterminism(), {
  walletAgeDays: 120,
  humanCheck: FRESH_CHECK,
  now: NOW,
});
check("engine result carries a verification decision", engineWithCheck.verification !== undefined && engineWithCheck.verification.state === "verified-human");
check("engine result without human check decides wallet-linked", engineNoCheck.verification.state === "wallet-linked" && !engineNoCheck.verification.verifiedHuman);
check("human check does not move any dimension", engineNoCheck.reputation.score === engineWithCheck.reputation.score && engineNoCheck.trust.score === engineWithCheck.trust.score && engineNoCheck.sybilResistance.score === engineWithCheck.sybilResistance.score);
check("human check is labelled", engineWithCheck.labels.includes("human-check-fresh") && engineNoCheck.labels.includes("human-check-missing"));
// 20. Native-balance Sybil signal (v2.1, 2026-12-21): a wallet
// with mainnet transactions but no native balance on any read
// mainnet is cheaper to fake — the farmer drains the wallet after
// farming. Same activity WITH balances scores 10 sybil higher;
// unknown balances (all reads failed) never penalise; a wallet
// with no transactions at all is not "drained", it is empty.
const drainedCheap = trustEngineFromWalletWithAge(
  withSignals({
    ethereum: { txCount: 5, hasBalance: false },
    polygon: { txCount: 20, hasBalance: false },
    base: { txCount: 20, hasBalance: false },
  }),
  2,
);
check("drained cheap seal: sybil exactly 10 below the funded twin", cheapSeal.sybilResistance.score - drainedCheap.sybilResistance.score === 10, `funded=${cheapSeal.sybilResistance.score} drained=${drainedCheap.sybilResistance.score}`);
check("drained cheap seal: labelled no-native-balance", drainedCheap.labels.includes("no-native-balance"));
check("drained cheap seal: sybil signal names the balance", drainedCheap.sybilResistance.signals.some((s) => s.includes("no native balance")));
// Honest interaction with V1: the drained wallet ALSO loses V1
// balance points (0 instead of 6), so its V1 score drops below
// the seal on its own — the V2 penalty is not what unseals it.
// The penalty matters for high-activity drained profiles, which
// still seal in V1: same activity WITH balances seals at 1.0, and
// the drained twin keeps the seal but loses 10 sybil.
check("drained cheap profile: V1 itself drops below the seal (balance points lost)", drainedCheap.legacyScore === 0.488 && !drainedCheap.legacyVerifiedHuman, `legacy=${drainedCheap.legacyScore}`);
const drainedOld = trustEngineFromWalletWithAge(
  withSignals({
    ethereum: { txCount: 40, hasBalance: false },
    polygon: { txCount: 30, hasBalance: false },
    base: { txCount: 30, hasBalance: false },
    arbitrum: { txCount: 20, hasBalance: false },
  }),
  730,
);
const fundedOld = trustEngineFromWalletWithAge(multiHumanityForDeterminism(), 730);
check("drained old wallet: still seals in V1 (high activity)", drainedOld.legacyVerifiedHuman === true && drainedOld.legacyScore === 1, `legacy=${drainedOld.legacyScore}`);
check("drained old wallet: sybil exactly 10 below the funded twin", fundedOld.sybilResistance.score - drainedOld.sybilResistance.score === 10, `funded=${fundedOld.sybilResistance.score} drained=${drainedOld.sybilResistance.score}`);
check("drained old wallet: labelled no-native-balance", drainedOld.labels.includes("no-native-balance"));
const unknownBalance = trustEngineFromWalletWithAge(
  withSignals({
    // Every mainnet unreadable — including the unpatched ones, whose
    // empty-fixture default is hasBalance: false, not null.
    ethereum: { txCount: 5, hasBalance: null },
    polygon: { txCount: 20, hasBalance: null },
    base: { txCount: 20, hasBalance: null },
    arbitrum: { txCount: 0, hasBalance: null },
    optimism: { txCount: 0, hasBalance: null },
  }),
  2,
);
check("unknown balances: no penalty, no label", unknownBalance.sybilResistance.score === cheapSeal.sybilResistance.score && !unknownBalance.labels.includes("no-native-balance"), `sybil=${unknownBalance.sybilResistance.score}`);
check("unknown balances: caveat says so, not fraud", unknownBalance.sybilResistance.caveats.some((c) => c.includes("no balance signal")));
const oneBalanceHeld = trustEngineFromWalletWithAge(
  withSignals({
    ethereum: { txCount: 5, hasBalance: false },
    polygon: { txCount: 20, hasBalance: true },
    base: { txCount: 20, hasBalance: false },
  }),
  2,
);
check("one balance held anywhere: no penalty", oneBalanceHeld.sybilResistance.score === cheapSeal.sybilResistance.score && !oneBalanceHeld.labels.includes("no-native-balance"));

// 21. Sealed-low-composite label (2026-12-21): the cheap seal
// (V1 0.548, composite 59.7) meets bar A at sybil 63.6 once it is
// 90+ days old, so "low-sybil-cost" misses it — but its composite
// stays below 60 while the old wallet's is 88.8. The label makes
// the cheap-seal population countable in the shadow.
const cheapAged = trustEngineFromWalletWithAge(cheapSealHumanity, 120);
check("cheap seal aged 120d: sybil over the 60 line (the known hole)", cheapAged.sybilResistance.score === 63.6, `sybil=${cheapAged.sybilResistance.score}`);
check("cheap seal aged 120d: labelled sealed-low-composite", cheapAged.labels.includes("sealed-low-composite"));
check("cheap seal aged 120d: composite still below 60", cheapAged.composite < 60, `composite=${cheapAged.composite}`);
check("old wallet: NOT labelled sealed-low-composite", !trustEngineFromWalletWithAge(multiHumanityForDeterminism(), 730).labels.includes("sealed-low-composite"));
check("below-seal wallet: NOT labelled sealed-low-composite", !trustEngineFromWallet(freshHumanity).labels.includes("sealed-low-composite"));

console.log(`\n${passed}/${total} passed, ${total - passed} failed`);
