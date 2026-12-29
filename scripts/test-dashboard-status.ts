/**
 * Rules behind the dashboard's seal checklist, "needs attention" list
 * and verification history (lib/dashboard-status.ts and the pure half
 * of lib/account-status.ts). No server and no database.
 *
 * Run: bun scripts/test-dashboard-status.ts
 */
import { readFileSync } from "node:fs";
import { humanCheckFacts, verificationEvents } from "../lib/account-status";
import {
  SEAL_WALLET_AGE_DAYS,
  attentionItems,
  daysUntil,
  sealRequirements,
  type AccountStatus,
  type AttentionInput,
} from "../lib/dashboard-status";
import { VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS } from "../lib/score";
import type { SessionVerificationState } from "../lib/verification";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`PASS ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name}\n  got      ${a}\n  expected ${e}`);
  }
}

const NOW = Date.parse("2026-12-29T12:00:00Z");
const inDays = (n: number) => new Date(NOW + n * 86_400_000).toISOString();

const verification = (over: Partial<SessionVerificationState> = {}): SessionVerificationState => ({
  state: "verified-human",
  accountVerified: true,
  walletScore: 0.8,
  walletAgeKnown: true,
  basicVerified: true,
  communityVerified: false,
  revoked: false,
  verifiedHuman: true,
  missing: [],
  humanCheckPassed: true,
  humanCheckExpiresAt: inDays(20),
  walletLinked: true,
  walletAgeDays: 400,
  grandfathered: false,
  grandfatheredUntil: null,
  revokedMethods: [],
  ...over,
});

const account = (over: Partial<AccountStatus> = {}): AccountStatus => ({
  hasIdentity: true,
  humanCheck: { status: "passed", passedAt: inDays(-10), expiresAt: inDays(20) },
  history: [],
  recovery: { remaining: 10, generatedAt: inDays(-1) },
  discord: null,
  zkCommitment: null,
  unavailable: [],
  ...over,
});

const input = (over: Partial<AttentionInput> = {}): AttentionInput => ({
  verification: verification(),
  account: account(),
  linkedMethods: 2,
  pass: { isPublic: true, handle: "ana" },
  sessionExpiresAt: NOW + 20 * 86_400_000,
  nowMs: NOW,
  ...over,
});
const kinds = (over: Partial<AttentionInput>) => attentionItems(input(over)).map((i) => i.kind);
const states = (...args: Parameters<typeof sealRequirements>) =>
  sealRequirements(...args).map((r) => `${r.id}:${r.state}`);

check("wallet-age bar matches lib/score", SEAL_WALLET_AGE_DAYS, VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS);

check("daysUntil rounds up", daysUntil(inDays(1.2), NOW), 2);
check("daysUntil without a clock", daysUntil(inDays(1), null), null);
check("daysUntil with a bad date", daysUntil("nope", NOW), null);

check("all four legs done", states(verification(), true, account().humanCheck, NOW), [
  "wallet:done", "score:done", "human-check:done", "wallet-age:done",
]);
check(
  "no wallet, never checked",
  states(
    verification({ walletLinked: false, walletAgeDays: null, humanCheckPassed: false, humanCheckExpiresAt: null }),
    false,
    { status: "none", passedAt: null, expiresAt: null },
    NOW,
  ),
  ["wallet:todo", "score:todo", "human-check:todo", "wallet-age:todo"],
);
check(
  "unknown wallet age is unknown, not failed",
  states(verification({ walletAgeDays: null }), true, null, NOW)[3],
  "wallet-age:unknown",
);
check(
  "expired check is told apart from never taken",
  states(
    verification({ humanCheckPassed: false, humanCheckExpiresAt: null }),
    true,
    { status: "expired", passedAt: inDays(-41), expiresAt: inDays(-11) },
    NOW,
  )[2],
  "human-check:expired",
);
check("revoked wallet is not done", states(verification({ revokedMethods: ["wallet"] }), true, null, NOW)[0], "wallet:todo");
check("89 days is not enough", states(verification({ walletAgeDays: 89 }), true, null, NOW)[3], "wallet-age:todo");
check("90 days is enough", states(verification({ walletAgeDays: 90 }), true, null, NOW)[3], "wallet-age:done");

check("healthy account has nothing to do", kinds({}), []);
check("loading or failed reads claim nothing", kinds({ account: null, linkedMethods: null }), []);
check(
  "check ending within a week",
  kinds({ verification: verification({ humanCheckExpiresAt: inDays(5) }) }),
  ["human-check-expiring"],
);
check(
  "expired check wins over expiring",
  kinds({
    verification: verification({ humanCheckPassed: false, humanCheckExpiresAt: null }),
    account: account({ humanCheck: { status: "expired", passedAt: inDays(-40), expiresAt: inDays(-10) } }),
  }),
  ["human-check-expired"],
);
check(
  "legacy seal without a fresh check",
  kinds({ verification: verification({ grandfathered: true, humanCheckPassed: false, grandfatheredUntil: inDays(9) }) }),
  ["seal-grandfathered"],
);
check(
  "warnings come before suggestions",
  kinds({
    linkedMethods: 1,
    account: account({ recovery: { remaining: 0, generatedAt: null } }),
    pass: { isPublic: false, handle: null, needsRevalidation: true },
  }),
  ["score-stale", "recovery-none", "single-method", "pass-private"],
);
check("two codes left", kinds({ account: account({ recovery: { remaining: 2, generatedAt: null } }) }), ["recovery-low"]);
check(
  "wallet-only session is never told to make codes",
  kinds({ account: account({ hasIdentity: false, humanCheck: null, recovery: null }) }),
  [],
);
check("session ending soon", kinds({ sessionExpiresAt: NOW + 86_400_000 }), ["session-expiring"]);
check("public pass without a handle", kinds({ pass: { isPublic: true, handle: null } }), ["pass-no-handle"]);

const row = (method: "antibot" | "wallet", passed: number, expires: number | null, status: "passed" | "revoked" = "passed") => ({
  method,
  status,
  passedAt: inDays(passed),
  expiresAt: expires === null ? null : inDays(expires),
  revokedAt: status === "revoked" ? inDays(-1) : null,
});
check("no check on file", humanCheckFacts([row("wallet", -3, null)], NOW).status, "none");
check("latest check decides", humanCheckFacts([row("antibot", -60, -30), row("antibot", -2, 28)], NOW).status, "passed");
check("a passed row past its date is expired", humanCheckFacts([row("antibot", -40, -10)], NOW).status, "expired");
check("a revoked row stays revoked", humanCheckFacts([row("antibot", -4, 26, "revoked")], NOW).status, "revoked");
check(
  "history is newest first and capped",
  verificationEvents([row("antibot", -60, -30), row("wallet", -1, null), row("antibot", -20, 10)], NOW, 2).map(
    (e) => `${e.method}:${e.status}`,
  ),
  ["wallet:passed", "antibot:passed"],
);
check(
  "history carries no evidence or reasons",
  Object.keys(
    verificationEvents([{ ...row("antibot", -4, 26), evidence: { secret: 1 }, revokeReason: "x" } as never], NOW)[0],
  ).sort(),
  ["expiresAt", "method", "passedAt", "revokedAt", "status"],
);

const route = readFileSync("app/api/auth/account-status/route.ts", "utf8");
check("account-status reads the session, never a caller-supplied id", /searchParams|request\.json/.test(route), false);
const csp = readFileSync("proxy.ts", "utf8");
check("CSP lets the human check open its frame", /frame-src 'self' https:\/\/challenges\.cloudflare\.com/.test(csp), true);

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll dashboard status checks passed");
