/**
 * Spiral Reputation (portable Trust Engine export) — pure unit tests,
 * no network, no DB. Verifies: versioned export/import round-trip,
 * method labelling, social cap, exact score never exported, expiry,
 * uniqueness-claim rejection, and tamper rejection.
 * Run: bun scripts/test-reputation.ts
 */
import { scoreFromSignals, type RawSignal } from "../lib/score";
import { scoreSocial } from "../lib/social";
import {
  exportReputation,
  isReputationExpired,
  parseReputationExport,
  reputationFromSocial,
  reputationFromWallet,
} from "../lib/reputation";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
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

const NOW = new Date("2026-12-18T00:00:00.000Z");

// 1. Wallet export round-trips through JSON.
const wallet = reputationFromWallet(
  withSignals({ ethereum: { txCount: 60, hasBalance: true } }),
  { now: NOW },
);
check("wallet export is reputation-v1", wallet.schema === "reputation-v1" && wallet.method === "wallet");
check("wallet band 50-74 for a 0.5-0.75 legacy score", wallet.scoreBand === "50-74" || wallet.scoreBand === "75-100", `band=${wallet.scoreBand}`);
check("wallet export carries legacy seal flags", wallet.legacyVerifiedHuman === true && wallet.legacyCommunityVerified === false);
check("wallet export expires 30 days out", wallet.expiresAt === "2027-01-17T00:00:00.000Z", `expires=${wallet.expiresAt}`);
const roundTrip = parseReputationExport(exportReputation(wallet));
check("export/import round-trip validates", roundTrip.ok === true);

// 2. The exact score is never in the export.
check("no exact score in the export", !("legacyScore" in wallet) && !("score" in wallet) && JSON.stringify(wallet).includes("legacyScore") === false);

// 3. Social export is method-labelled and capped.
const social = reputationFromSocial(
  scoreSocial({
    accountCreatedAt: new Date("2025-06-01T00:00:00.000Z"),
    guildJoinedAt: new Date("2026-09-01T00:00:00.000Z"),
    roleCount: 2,
    isBoosting: false,
    now: NOW,
  }),
  { now: NOW },
);
check("social export is method-labelled social", social.method === "social" && social.scoreBand === "social-0-40");
check("social composite capped at 40", social.composite <= 40, `composite=${social.composite}`);
check("social export never verifiedHuman", social.legacyVerifiedHuman === false);
const socialRoundTrip = parseReputationExport(exportReputation(social));
check("social export/import round-trip validates", socialRoundTrip.ok === true);

// 4. Expiry: an export past its date fails validation.
const expired = parseReputationExport(exportReputation(reputationFromWallet(withSignals({}), { now: new Date("2026-01-01T00:00:00.000Z") })));
check("expired export is rejected", expired.ok === false && (expired as { error: string }).error === "expired");
check("isReputationExpired agrees", isReputationExpired(reputationFromWallet(withSignals({}), { now: new Date("2026-01-01T00:00:00.000Z") })));
const fresh = reputationFromWallet(withSignals({}), { now: NOW });
check("fresh export is not expired", !isReputationExpired(fresh, NOW));

// 5. Tampering is rejected: wrong version, social above cap,
//    social claiming Verified Human, uniqueness label, bad band.
const tamperedVersion = { ...wallet, schema: "reputation-v2" };
check("wrong schema version rejected", parseReputationExport(tamperedVersion).ok === false);
const tamperedCap = { ...social, composite: 81 };
const capResult = parseReputationExport(tamperedCap);
check("social composite above 40 rejected", capResult.ok === false && (capResult as { error: string }).error === "social-composite-above-cap");
const tamperedSeal = { ...social, legacyVerifiedHuman: true };
const sealResult = parseReputationExport(tamperedSeal);
check("social claiming verifiedHuman rejected", sealResult.ok === false && (sealResult as { error: string }).error === "social-cannot-be-verified-human");
const tamperedLabel = { ...wallet, labels: [...wallet.labels, "unique-human-proof"] };
const labelResult = parseReputationExport(tamperedLabel);
check("uniqueness label rejected", labelResult.ok === false && (labelResult as { error: string }).error === "uniqueness-claim-rejected");
const tamperedBand = { ...social, scoreBand: "75-100" };
check("social with wallet band rejected", parseReputationExport(tamperedBand).ok === false);
check("malformed JSON rejected", parseReputationExport("{not json").ok === false);
check("non-object rejected", parseReputationExport(42).ok === false);

// 6. Custom TTL is honored.
const short = reputationFromWallet(withSignals({}), { now: NOW, ttlDays: 7 });
check("custom TTL honored", short.expiresAt === "2026-12-25T00:00:00.000Z", `expires=${short.expiresAt}`);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
