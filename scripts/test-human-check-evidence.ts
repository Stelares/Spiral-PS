/**
 * Human-check evidence for the V2 shadow (2026-12-21).
 *
 * The shadow table has human_check_known/fresh columns, but no call
 * site ever passed a human check — every production row recorded
 * known=false. `humanCheckEvidenceFromRows` is the bridge: the
 * latest antibot verification row becomes a V2 HumanCheckInput.
 * Pure (no DB), so it is tested without a database; the async
 * wrapper (`getCurrentHumanCheckEvidence`) is a thin read over
 * `listVerifications` and is exercised through the route-level
 * best-effort calls.
 *
 * Run: bun scripts/test-human-check-evidence.ts
 */
import { humanCheckEvidenceFromRows } from "../lib/verification";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const base = {
  provider: "turnstile",
  passedAt: "2026-12-18T11:00:00Z",
  expiresAt: "2027-01-17T11:00:00Z",
  revokedAt: null,
  revokeReason: null,
} as const;

check(
  "no rows → null (no check on record)",
  humanCheckEvidenceFromRows([]) === null,
);
check(
  "non-antibot rows are ignored",
  humanCheckEvidenceFromRows([
    { method: "wallet", provider: null, status: "passed", passedAt: "2026-12-18T11:00:00Z", expiresAt: null, revokedAt: null, revokeReason: null },
  ]) === null,
);
const fresh = humanCheckEvidenceFromRows([
  { method: "antibot", status: "passed", ...base },
]);
check(
  "latest antibot row maps to evidence (provider + dates, not revoked)",
  fresh != null &&
    fresh.provider === "turnstile" &&
    fresh.passedAt === "2026-12-18T11:00:00Z" &&
    fresh.expiresAt === "2027-01-17T11:00:00Z" &&
    fresh.revoked === false,
  JSON.stringify(fresh),
);
const expired = humanCheckEvidenceFromRows([
  { method: "antibot", status: "expired", ...base, expiresAt: "2026-12-01T00:00:00Z" },
]);
check(
  "expired record is still evidence (freshness is the engine's job, not the reader's)",
  expired != null && expired.expiresAt === "2026-12-01T00:00:00Z" && expired.revoked === false,
);
const revoked = humanCheckEvidenceFromRows([
  { method: "antibot", status: "revoked", ...base, revokedAt: "2026-12-19T00:00:00Z", revokeReason: "abuse finding" },
]);
check(
  "revoked record maps revoked=true with the reason",
  revoked != null && revoked.revoked === true && revoked.revokeReason === "abuse finding",
  JSON.stringify(revoked),
);
const revokedByDateOnly = humanCheckEvidenceFromRows([
  { method: "antibot", status: "passed", ...base, revokedAt: "2026-12-19T00:00:00Z", revokeReason: null },
]);
check(
  "revokedAt set without status revoked still counts as revoked",
  revokedByDateOnly != null && revokedByDateOnly.revoked === true,
);
const latest = humanCheckEvidenceFromRows([
  { method: "antibot", status: "passed", ...base, passedAt: "2026-12-01T11:00:00Z", expiresAt: "2026-12-31T11:00:00Z" },
  { method: "antibot", status: "passed", ...base, passedAt: "2026-12-18T11:00:00Z", expiresAt: "2027-01-17T11:00:00Z" },
  { method: "wallet", provider: null, status: "passed", passedAt: "2026-12-20T11:00:00Z", expiresAt: null, revokedAt: null, revokeReason: null },
]);
check(
  "latest antibot row wins, even when a newer wallet row exists",
  latest != null && latest.passedAt === "2026-12-18T11:00:00Z",
  JSON.stringify(latest),
);
const nullExpiry = humanCheckEvidenceFromRows([
  { method: "antibot", status: "passed", ...base, expiresAt: null },
]);
check(
  "null expiry is preserved (engine fail-closes it to unknown-expiry)",
  nullExpiry != null && nullExpiry.expiresAt === null,
);
const nullProvider = humanCheckEvidenceFromRows([
  { method: "antibot", status: "passed", ...base, provider: null },
]);
check(
  "null provider falls back to the antibot label (never a crash)",
  nullProvider != null && nullProvider.provider === "antibot",
);

console.log(`\n${passed}/${total} passed — human-check evidence`);
