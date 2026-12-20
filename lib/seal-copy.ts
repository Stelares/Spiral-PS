/**
 * Seal copy kept in one place (C4). The seal-state labels and the
 * "what's missing" requirement labels were written out in both
 * components/PassCard.tsx (the public card) and
 * components/DashboardClient.tsx (the dashboard summary); a label
 * change should be one edit.
 *
 * Divergences preserved, not unified: PassCard's badge says
 * "Verified" (not "Verified Human") and its "In Progress" state has
 * no dashboard equivalent; the dashboard's "Account Verified" state
 * has no PassCard equivalent. Those literals stay at their call sites.
 */

import type { SessionVerificationState } from "./verification";

/** Display labels for the verification states both surfaces render. */
export const SEAL_STATE_LABELS = {
  verifiedHuman: "Verified Human",
  communityVerified: "Community Verified",
  basicVerified: "Basic Verified",
  notVerified: "Not Verified Yet",
  humanCheckPassed: "Human Check Passed",
  walletLinked: "Wallet Linked",
  inProgress: "In Progress",
  accountVerified: "Account Verified",
} as const;

/**
 * What the Verified Human seal still needs, keyed by the `missing`
 * codes lib/verification.ts returns. Used by the dashboard's
 * "the seal also needs ..." sentences; the public PassCard never
 * renders missing reasons, so it does not use this map.
 */
export const MISSING_REQUIREMENT_LABELS: Record<string, string> = {
  wallet: "a linked wallet",
  score: "50 points",
  "human-check": "a fresh human check",
  "wallet-age": "a wallet active 90+ days",
};

/** Map a verification `missing` list to its display labels. */
export function missingRequirementLabels(
  missing: SessionVerificationState["missing"] | undefined,
): string[] {
  return (missing ?? []).map((m) => MISSING_REQUIREMENT_LABELS[m] ?? m);
}
