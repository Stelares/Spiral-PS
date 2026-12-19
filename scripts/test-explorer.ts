#!/usr/bin/env bun
/**
 * Explorer seal-label tests — the label decision is pure, so it is
 * tested directly from app/explorer/ExplorerLookup.tsx.
 *
 * The regression case: a wallet pass with the legacy score seal
 * (isVerified: true, score 50+) but WITHOUT the new Verified Human
 * bar (verifiedHuman: false — no fresh human check / wallet under
 * 90 days) must render "In Progress", never "Verified Human"
 * (same P1 rule as components/PassCard.tsx).
 *
 * Run: bun scripts/test-explorer.ts
 */
import { explorerSealLabel } from "../app/explorer/ExplorerLookup";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  if (ok) {
    passed++;
    console.log(`  ok  ${name}${extra}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra}`);
  }
}

check(
  "wallet verifiedHuman → Verified Human",
  explorerSealLabel({ method: "wallet", verifiedHuman: true, communityVerified: false }) === "Verified Human",
);
check(
  "wallet legacy seal only (verifiedHuman false) → In Progress",
  explorerSealLabel({ method: "wallet", verifiedHuman: false, communityVerified: false }) === "In Progress",
);
check(
  "wallet neither → In Progress",
  explorerSealLabel({ method: "wallet", verifiedHuman: false, communityVerified: false }) === "In Progress",
);
check(
  "social sealed → Community Verified",
  explorerSealLabel({ method: "social", verifiedHuman: false, communityVerified: true }) === "Community Verified",
);
check(
  "social unsealed → In Progress",
  explorerSealLabel({ method: "social", verifiedHuman: false, communityVerified: false }) === "In Progress",
);
check(
  "social never Verified Human even if flagged",
  explorerSealLabel({ method: "social", verifiedHuman: true, communityVerified: true }) === "Community Verified",
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
