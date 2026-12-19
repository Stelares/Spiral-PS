/**
 * Verification state machine tests (P1 — review §5.2).
 * Run: bun scripts/test-verification-state.ts
 *
 * Pure tests always run. DB tests run only when a database URL is
 * configured (DATABASE_URL / POSTGRES_URL) and clean up after
 * themselves; without a DB they are reported as skipped, not failed.
 *
 * Coverage map (review §5.2):
 *   T1  /verify + dashboard branch on state — pure state tests below;
 *       the render/redirect half is NOT proven live here (no browser
 *       in this environment) and is marked as such.
 *   T2  session JWT carries no verification snapshot.
 *   T3  persistent state machine (record / list / revoke / recompute).
 *   T4  human-check route — P2-owned; this file only checks the route
 *       and P2's tests exist, it does NOT re-test the vendor flow.
 *   T5  link-wallet flow — needs a live server + RPC; not proven live.
 *   T6  getVerificationState from DB evidence.
 *   T7  credential minting from fresh state — DB-gated (mint path
 *       itself is covered by scripts/test-credential.ts).
 *   T8  ZK commitment gating — needs a live server; not proven live.
 *   T9  Discord grant revocation — pure revoked flag + DB-gated state.
 *   T13 grandfathering (legacy seal kept until 90-day revalidation).
 *   T15 human-check expiry falls back, never auto-extends.
 *   T16 dashboard state branching — pure state tests; render half
 *       not proven live (same caveat as T1).
 *   T19 public API verification.* fields shape.
 *   T20 no silent reclassification (wallet-only maps to walletLinked).
 *   T21 revocation propagation (record → revoke → fresh state).
 *   T23 copy honesty — no absolute "50 points earns the seal" claim
 *       remains in the shipped UI copy.
 *   T10–T14 human-check-dependent tests are P2's (route + Turnstile);
 *       they are marked pending P2 here and NOT faked.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  claimHumanCheckToken,
  computeVerificationState,
  emptyVerificationState,
  getCurrentHumanCheck,
  getVerificationState,
  hashHumanCheckNonce,
  hashTurnstileToken,
  humanCheckStateFromRows,
  isHumanCheckTokenReplay,
  listVerifications,
  publicVerificationFields,
  recordHumanCheck,
  recordVerification,
  recordWalletVerification,
  recomputeIdentityVerification,
  revokeVerification,
  sessionVerificationFields,
  VERIFIED_HUMAN_BAR_SINCE,
  type VerificationEvidenceInput,
} from "../lib/verification";
import { createIdentity, hashSubject, linkAccount } from "../lib/auth-identity";
import { getDb } from "../lib/db";
import { maskAddress } from "../lib/pass";
import { parseSessionToken, signSessionToken } from "../lib/session";

const TEST_SECRET = new TextEncoder().encode("test-verification-state-secret");

let passed = 0;
let failed = 0;
let skipped = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}:`, err instanceof Error ? err.message : err);
  }
}

function skip(name: string, reason = "no database configured") {
  skipped++;
  console.log(`skip - ${name} (${reason})`);
}

function assert(cond: unknown, label: string): asserts cond {
  if (!cond) throw new Error(label);
}

const DAYS = 24 * 60 * 60 * 1000;
// Fixed "now" for the pure tests: 30 days after the new bar took
// effect (2026-12-19). Using the real clock would make "first seen
// 10 days ago" a legacy wallet whenever the suite runs before the
// bar date — the grandfathering tests below pin the boundary
// explicitly instead.
const NOW = VERIFIED_HUMAN_BAR_SINCE.getTime() + 30 * DAYS;
const iso = (ms: number) => new Date(ms).toISOString();

/** Base evidence: post-bar wallet, sealed, fresh score, age 120d. */
function baseEvidence(overrides: Partial<VerificationEvidenceInput> = {}): VerificationEvidenceInput {
  return {
    walletLinked: true,
    walletAddress: "0x1111111111111111111111111111111111111111",
    walletScore: 0.8,
    walletSealed: true,
    walletAgeDays: 120,
    walletFirstSeenAt: iso(VERIFIED_HUMAN_BAR_SINCE.getTime() + 1 * DAYS),
    walletScoreUpdatedAt: iso(NOW - 1 * DAYS),
    walletRevalidatedAfterStale: false,
    humanCheckPassed: true,
    humanCheckExpiresAt: iso(NOW + 20 * DAYS),
    communityVerified: false,
    revokedMethods: [],
    ...overrides,
  };
}

// --- T2: no verification snapshot in the session JWT -------------------------
await check("T2: new session token carries no isHumanVerified claim", async () => {
  const token = await signSessionToken(
    {
      address: "0x1111111111111111111111111111111111111111",
      createdAt: NOW,
      identityId: "identity_state_test",
      methods: ["wallet", "google"],
    },
    TEST_SECRET,
  );
  const parsed = await parseSessionToken(token, TEST_SECRET);
  assert(parsed !== null, "token parses");
  assert(
    (parsed.claims as unknown as Record<string, unknown>).isHumanVerified === undefined,
    "isHumanVerified must not be minted",
  );
  assert(parsed.claims.identityId === "identity_state_test", "identityId carried");
});

// --- Bar A matrix (T1/T6 pure part) -----------------------------------------
await check("T1/T6: all four legs met -> verified-human, nothing missing", () => {
  const s = computeVerificationState(baseEvidence(), NOW);
  assert(s.verifiedHuman === true, "verifiedHuman");
  assert(s.state === "verified-human", "state is verified-human");
  assert(s.missing.length === 0, "nothing missing");
  assert(s.humanCheckPassed === true, "human check passed");
  assert(s.walletAgeKnown === true, "age known");
});

await check("T1/T6: no wallet -> account, missing wallet", () => {
  const s = computeVerificationState(
    baseEvidence({ walletLinked: false, walletAddress: null, walletScore: null, walletSealed: false, walletAgeDays: null, walletFirstSeenAt: null, walletScoreUpdatedAt: null, humanCheckPassed: false, humanCheckExpiresAt: null }),
    NOW,
  );
  assert(s.verifiedHuman === false, "not verified");
  assert(s.state === "account", "state is account");
  assert(JSON.stringify(s.missing) === JSON.stringify(["wallet"]), "missing wallet");
});

await check("T1/T6: wallet + score below 50 -> wallet-linked, missing score", () => {
  // No fresh human check here, so the state is wallet-linked (a fresh
  // check outranks it — see the precedence test below).
  const s = computeVerificationState(
    baseEvidence({ walletScore: 0.3, walletSealed: false, humanCheckPassed: false, humanCheckExpiresAt: null }),
    NOW,
  );
  assert(s.verifiedHuman === false, "not verified");
  assert(s.state === "wallet-linked", "state is wallet-linked");
  assert(JSON.stringify(s.missing) === JSON.stringify(["score"]), "missing score");
});

await check("T1/T6: precedence — a fresh human check outranks wallet-linked", () => {
  const s = computeVerificationState(baseEvidence({ walletScore: 0.3, walletSealed: false }), NOW);
  assert(s.verifiedHuman === false, "not verified");
  assert(s.state === "human-check-passed", "fresh check is the headline state");
  assert(JSON.stringify(s.missing) === JSON.stringify(["score"]), "score still the missing leg");
});

await check("T1/T6: wallet + score 50+, no human check -> wallet-linked, missing human-check", () => {
  const s = computeVerificationState(baseEvidence({ humanCheckPassed: false, humanCheckExpiresAt: null }), NOW);
  assert(s.verifiedHuman === false, "not verified");
  assert(s.state === "wallet-linked", "state is wallet-linked");
  assert(JSON.stringify(s.missing) === JSON.stringify(["human-check"]), "missing human-check");
});

await check("T1/T6: wallet age 89 days -> wallet-linked, missing wallet-age", () => {
  const s = computeVerificationState(baseEvidence({ walletAgeDays: 89 }), NOW);
  assert(s.verifiedHuman === false, "89 days is below the floor");
  assert(JSON.stringify(s.missing) === JSON.stringify(["wallet-age"]), "missing wallet-age");
});

await check("T1/T6: wallet age exactly 90 days -> verified-human", () => {
  const s = computeVerificationState(baseEvidence({ walletAgeDays: 90 }), NOW);
  assert(s.verifiedHuman === true, "90 days meets the floor");
});

await check("T1/T6: wallet age unknown -> caps, never fraud, missing wallet-age", () => {
  const s = computeVerificationState(baseEvidence({ walletAgeDays: null }), NOW);
  assert(s.verifiedHuman === false, "unknown age does not meet the bar");
  assert(s.walletAgeKnown === false, "age unknown");
  assert(JSON.stringify(s.missing) === JSON.stringify(["wallet-age"]), "missing wallet-age");
  assert(s.revoked === false, "unknown age is not a revocation or fraud flag");
});

// --- T13: grandfathering ------------------------------------------------------
await check("T13: legacy wallet, sealed, fresh score -> grandfathered seal kept", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletFirstSeenAt: iso(VERIFIED_HUMAN_BAR_SINCE.getTime() - 30 * DAYS),
      walletScoreUpdatedAt: iso(NOW - 5 * DAYS),
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      walletAgeDays: null,
    }),
    NOW,
  );
  assert(s.grandfathered === true, "grandfathered");
  assert(s.verifiedHuman === true, "seal kept");
  assert(s.state === "verified-human", "state is verified-human");
  assert(s.grandfatheredUntil !== null, "grandfatheredUntil set");
});

await check("T13: legacy wallet, score stale (90+ days) -> grandfathering lapses", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletFirstSeenAt: iso(VERIFIED_HUMAN_BAR_SINCE.getTime() - 30 * DAYS),
      walletScoreUpdatedAt: iso(NOW - 91 * DAYS),
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      walletAgeDays: null,
    }),
    NOW,
  );
  assert(s.grandfathered === false, "not grandfathered once stale");
  assert(s.verifiedHuman === false, "seal lapses at revalidation");
  assert(JSON.stringify(s.missing) === JSON.stringify(["human-check"]), "human check now required");
});

await check("T13: legacy wallet, revalidated after stale -> grandfathering ends permanently", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletFirstSeenAt: iso(VERIFIED_HUMAN_BAR_SINCE.getTime() - 30 * DAYS),
      walletScoreUpdatedAt: iso(NOW - 1 * DAYS),
      walletRevalidatedAfterStale: true,
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      walletAgeDays: null,
    }),
    NOW,
  );
  assert(s.grandfathered === false, "revalidation after stale ends grandfathering");
  assert(s.verifiedHuman === false, "bar A now applies");
});

await check("T13: wallet first verified on/after the bar date -> no grandfathering", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletFirstSeenAt: iso(VERIFIED_HUMAN_BAR_SINCE.getTime() + 1 * DAYS),
      walletScoreUpdatedAt: iso(NOW - 1 * DAYS),
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      walletAgeDays: null,
    }),
    NOW,
  );
  assert(s.grandfathered === false, "post-bar wallet is not legacy");
  assert(s.verifiedHuman === false, "must meet bar A from day one");
});

// --- T15: expiry ----------------------------------------------------------------
await check("T15: expired human check falls back to wallet-linked, never auto-extends", () => {
  const s = computeVerificationState(
    baseEvidence({ humanCheckPassed: true, humanCheckExpiresAt: iso(NOW - 1 * DAYS) }),
    NOW,
  );
  assert(s.humanCheckPassed === false, "expired check is not passed");
  assert(s.humanCheckExpiresAt === null, "expired expiry is cleared");
  assert(s.verifiedHuman === false, "seal falls back");
  assert(s.state === "wallet-linked", "falls back to wallet-linked");
  assert(JSON.stringify(s.missing) === JSON.stringify(["human-check"]), "check must be re-taken");
});

await check("T15: humanCheckStateFromRows — expired row and revoked row both fail", () => {
  const rows = [
    { method: "antibot" as const, status: "passed" as const, expiresAt: iso(NOW - 1000), passedAt: iso(NOW - 31 * DAYS) },
  ];
  assert(humanCheckStateFromRows(rows, NOW).humanCheckPassed === false, "expired row fails");
  const revoked = [
    { method: "antibot" as const, status: "revoked" as const, expiresAt: iso(NOW + 20 * DAYS), passedAt: iso(NOW - 1 * DAYS) },
  ];
  assert(humanCheckStateFromRows(revoked, NOW).humanCheckPassed === false, "revoked row fails");
  const fresh = [
    { method: "antibot" as const, status: "passed" as const, expiresAt: iso(NOW + 20 * DAYS), passedAt: iso(NOW - 1 * DAYS) },
  ];
  const ok = humanCheckStateFromRows(fresh, NOW);
  assert(ok.humanCheckPassed === true, "fresh row passes");
  assert(ok.expiresAt === iso(NOW + 20 * DAYS), "expiry carried");
});

// --- T20: no silent reclassification -------------------------------------------
await check("T20: wallet-only evidence maps to walletLinked, never to humanCheckPassed", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletFirstSeenAt: iso(NOW - 5 * DAYS),
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
    }),
    NOW,
  );
  assert(s.walletLinked === true, "wallet linked");
  assert(s.humanCheckPassed === false, "no human check inferred from a wallet");
  assert(s.verifiedHuman === false, "no seal from a wallet alone");
  assert(s.state === "wallet-linked", "honest lower state");
  assert(s.communityVerified === false, "no community seal inferred either");
});

// --- T16/T1: state branching ------------------------------------------------------
await check("T16: community-verified state outranks wallet-linked, never Verified Human", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletLinked: false,
      walletAddress: null,
      walletScore: null,
      walletSealed: false,
      walletAgeDays: null,
      walletFirstSeenAt: null,
      walletScoreUpdatedAt: null,
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      communityVerified: true,
    }),
    NOW,
  );
  assert(s.state === "community-verified", "community state");
  assert(s.verifiedHuman === false, "social never earns Verified Human");
});

await check("T16: human-check-passed state when only the check is held", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletLinked: false,
      walletAddress: null,
      walletScore: null,
      walletSealed: false,
      walletAgeDays: null,
      walletFirstSeenAt: null,
      walletScoreUpdatedAt: null,
      communityVerified: false,
    }),
    NOW,
  );
  assert(s.state === "human-check-passed", "human-check state");
  assert(s.verifiedHuman === false, "check alone is not the seal");
});

await check("T1/T16: empty state is account with wallet missing", () => {
  const s = emptyVerificationState();
  assert(s.accountVerified === false, "nothing verified");
  assert(s.state === "account", "account state");
  assert(JSON.stringify(s.missing) === JSON.stringify(["wallet"]), "missing wallet");
});

// --- Basic Verified (2026-12-18): account + fresh human check ----------------
await check("basic: Google identity + fresh human check -> basicVerified, never Verified Human", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletLinked: false,
      walletAddress: null,
      walletScore: null,
      walletSealed: false,
      walletAgeDays: null,
      walletFirstSeenAt: null,
      walletScoreUpdatedAt: null,
      communityVerified: false,
    }),
    NOW,
  );
  assert(s.basicVerified === true, "basicVerified");
  assert(s.verifiedHuman === false, "check alone is never the seal");
  assert(s.state === "human-check-passed", "state is human-check-passed");
  assert(s.humanCheckExpiresAt === iso(NOW + 20 * DAYS), "expiry carried");
});

await check("basic: expired human check -> basicVerified false, no auto-extension", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletLinked: false,
      walletAddress: null,
      walletScore: null,
      walletSealed: false,
      walletAgeDays: null,
      walletFirstSeenAt: null,
      walletScoreUpdatedAt: null,
      humanCheckPassed: true,
      humanCheckExpiresAt: iso(NOW - 1 * DAYS),
    }),
    NOW,
  );
  assert(s.basicVerified === false, "expired check is not basic");
  assert(s.humanCheckPassed === false, "check itself expired");
  assert(s.state === "account", "falls back to account");
});

await check("basic: revoked antibot method -> basicVerified false", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletLinked: false,
      walletAddress: null,
      walletScore: null,
      walletSealed: false,
      walletAgeDays: null,
      walletFirstSeenAt: null,
      walletScoreUpdatedAt: null,
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      revokedMethods: ["antibot"],
    }),
    NOW,
  );
  assert(s.basicVerified === false, "revoked check is not basic");
  assert(s.revoked === true, "revoked flag set");
});

await check("basic: full-bar wallet user also holds basic (unchanged bar, additive level)", () => {
  const s = computeVerificationState(baseEvidence(), NOW);
  assert(s.basicVerified === true, "wallet user with fresh check is basic too");
  assert(s.verifiedHuman === true, "seal unchanged");
  assert(s.state === "verified-human", "seal outranks basic as the headline state");
});

await check("basic: social-only user is never basicVerified (Community Verified stays separate)", () => {
  const s = computeVerificationState(
    baseEvidence({
      walletLinked: false,
      walletAddress: null,
      walletScore: null,
      walletSealed: false,
      walletAgeDays: null,
      walletFirstSeenAt: null,
      walletScoreUpdatedAt: null,
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
      communityVerified: true,
    }),
    NOW,
  );
  assert(s.basicVerified === false, "no human check, no basic");
  assert(s.communityVerified === true, "social seal kept");
  assert(s.verifiedHuman === false, "social never earns the seal");
});

await check("basic: empty state is not basicVerified", () => {
  assert(emptyVerificationState().basicVerified === false, "nothing verified, nothing basic");
});

// --- T19: public API fields --------------------------------------------------------
await check("T19: publicVerificationFields exposes exactly the six API fields", () => {
  const fields = publicVerificationFields(computeVerificationState(baseEvidence(), NOW));
  assert(fields.accountVerified === true, "accountVerified");
  assert(fields.walletLinked === true, "walletLinked");
  assert(fields.humanCheckPassed === true, "humanCheckPassed");
  assert(fields.humanCheckExpiresAt === iso(NOW + 20 * DAYS), "humanCheckExpiresAt");
  assert(fields.basicVerified === true, "basicVerified");
  assert(fields.communityVerified === false, "communityVerified");
  assert(Object.keys(fields).length === 6, "exactly six fields");
  assert(!("verifiedHuman" in fields), "verifiedHuman stays top-level, not inside verification.*");
});

// --- Session fields: /api/auth/me + /api/auth/session never leak the full address ---
await check("sessionVerificationFields omits walletAddress, keeps the dashboard fields", () => {
  const state = computeVerificationState(baseEvidence(), NOW);
  assert(state.walletAddress !== null, "precondition: raw state has the address");
  const fields = sessionVerificationFields(state);
  assert(!("walletAddress" in fields), "no walletAddress key at all");
  assert(!JSON.stringify(fields).includes(state.walletAddress as string), "no full address in the payload");
  assert(fields.verifiedHuman === state.verifiedHuman, "verifiedHuman kept");
  assert(fields.state === state.state, "state kept");
  assert(fields.grandfathered === state.grandfathered, "grandfathered kept");
  assert(fields.grandfatheredUntil === state.grandfatheredUntil, "grandfatheredUntil kept");
  assert(fields.missing.length === state.missing.length, "missing kept");
  assert(fields.humanCheckExpiresAt === state.humanCheckExpiresAt, "humanCheckExpiresAt kept");
  assert(fields.walletScore === state.walletScore, "walletScore kept");
  assert(fields.walletAgeDays === state.walletAgeDays, "walletAgeDays kept");
});

// --- T9/T21 pure: revocation flag ---------------------------------------------------
await check("T9/T21: revokedMethods sets revoked (legs are dropped by the reader, see DB test)", () => {
  const s = computeVerificationState(baseEvidence({ revokedMethods: ["wallet"] }), NOW);
  assert(s.revoked === true, "revoked flag");
  assert(JSON.stringify(s.revokedMethods) === JSON.stringify(["wallet"]), "method named");
});

// --- Token hash helpers (pure) ------------------------------------------------------
await check("token helpers: hashTurnstileToken / hashHumanCheckNonce are deterministic, distinct, hashed", () => {
  const a = hashTurnstileToken("token-abc");
  const b = hashTurnstileToken("token-abc");
  const c = hashTurnstileToken("token-def");
  assert(a === b, "same token, same hash");
  assert(a !== c, "different token, different hash");
  assert(!a.includes("token-abc"), "raw token never in the hash");
  assert(a.length === 64, "sha256 hex");
  assert(hashHumanCheckNonce("n1") === hashHumanCheckNonce("n1"), "nonce hash deterministic");
  assert(hashHumanCheckNonce("n1") !== hashHumanCheckNonce("n2"), "nonce hash distinct");
});

// --- T23: copy honesty (shipped UI copy) ----------------------------------------------
await check("T23: no absolute '50 points earns the seal' claim in shipped UI copy", () => {
  const root = process.cwd();
  const files = [
    "app/page.tsx",
    "app/about/page.tsx",
    "app/pricing/page.tsx",
    "app/support/page.tsx",
    "app/giveaway/page.tsx",
    "app/terms/page.tsx",
    "app/verify/page.tsx",
    "app/trust/page.tsx",
    "app/docs/page.tsx",
    "app/auth/sign-in/page.tsx",
    "components/DashboardClient.tsx",
    "components/VerifyFlow.tsx",
  ];
  const banned = [
    "50 points earns the seal",
    "Score 50 or above earns the Verified Human seal",
    "50 or more earns the Verified Human seal",
    "Verified Human requires a wallet with on-chain history",
    "only way to earn the Verified Human seal",
    "Your wallet is the way to prove you are human",
  ];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    for (const phrase of banned) {
      assert(!text.includes(phrase), `${file} still claims: "${phrase}"`);
    }
  }
});

// --- T4 / T10–T14: human-check route is P2-owned ---------------------------------------
await check("T4/T10-T14 (P2): human-check route + P2 tests exist — not faked here", () => {
  const root = process.cwd();
  assert(existsSync(join(root, "app/api/auth/human-check/route.ts")), "P2 route exists");
  assert(existsSync(join(root, "scripts/test-human-check.ts")), "P2 tests exist");
  assert(existsSync(join(root, "lib/turnstile.ts")), "turnstile helper exists");
  // The vendor flow (Turnstile server-side verify, replay, rate limit)
  // is P2's to prove in scripts/test-human-check.ts — this file asserts
  // only the seam P1 depends on: recordHumanCheck claims the token hash
  // first (DB test below) and the route calls recomputeIdentityVerification.
  const route = readFileSync(join(root, "app/api/auth/human-check/route.ts"), "utf8");
  assert(route.includes("recomputeIdentityVerification"), "route recomputes identity state after recording");
});

// --- Live-server tests: honestly not proven here ---------------------------------------
skip("T5: link-wallet flow end-to-end (needs a live server + RPC)", "no live server in this environment");
skip("T8: ZK commitment gating end-to-end (needs a live server)", "no live server in this environment");
skip("T1/T16 (render half): /verify + dashboard render each state", "no browser in this environment — pure state tests above cover the decision, not the render");

// --- DB tests (skipped without a database) ----------------------------------------------
const db = getDb();
const dbTestNames = [
  "DB T3: recordVerification appends rows, listVerifications newest first",
  "DB T3/T6: recordHumanCheck claims token hash once; replay returns null",
  "DB T3/T21: revokeVerification marks revoked; fresh state drops the check",
  "DB T6: full bar via DB evidence -> verified-human from getVerificationState",
  "DB T6: recomputeIdentityVerification writes the identity columns",
  "DB T9: isVerificationRevokedForWalletAddress reflects a revoked wallet",
];
if (!db) {
  for (const name of dbTestNames) skip(name);
} else {
  const createdIdentityIds: string[] = [];
  const createdWallets: string[] = [];
  const createdTokenHashes: string[] = [];
  const cleanup = async () => {
    for (const id of createdIdentityIds) {
      await db.query("DELETE FROM v2_human_check_tokens WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_verifications WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_linked_accounts WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_identities WHERE id = $1", [id]).catch(() => null);
    }
    for (const address of createdWallets) {
      await db.query("DELETE FROM v2_users WHERE address = $1", [address]).catch(() => null);
    }
  };

  await check(dbTestNames[0], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const first = await recordVerification(identity.id, { method: "wallet", provider: "evm", evidence: { score: 0.4 } });
    const second = await recordVerification(identity.id, { method: "wallet", provider: "evm", evidence: { score: 0.8 } });
    assert(first.id !== second.id, "append-only: two distinct rows");
    const rows = await listVerifications(identity.id);
    assert(rows.length >= 2, "both rows listed");
    assert(rows[0].id === second.id, "newest first");
    assert(rows[0].status === "passed", "new row is passed");
    assert((rows[0].evidence as { score: number }).score === 0.8, "evidence kept per row, not overwritten");
  });

  await check(dbTestNames[1], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const tokenHash = hashTurnstileToken(`test-token-${identity.id}`);
    createdTokenHashes.push(tokenHash);
    assert((await isHumanCheckTokenReplay(tokenHash)) === false, "token not a replay before claim");
    const rowId = await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash });
    assert(rowId !== null, "first record succeeds");
    assert((await isHumanCheckTokenReplay(tokenHash)) === true, "token is a replay after claim");
    assert((await claimHumanCheckToken(tokenHash, identity.id)) === false, "second claim loses the race");
    assert((await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash })) === null, "replayed token never records twice");
    const checkState = await getCurrentHumanCheck(identity.id);
    assert(checkState.humanCheckPassed === true, "check passes after record");
    assert(checkState.expiresAt !== null, "expiry set (30 days)");
  });

  await check(dbTestNames[2], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const tokenHash = hashTurnstileToken(`test-token-revoke-${identity.id}`);
    createdTokenHashes.push(tokenHash);
    await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash });
    assert((await getCurrentHumanCheck(identity.id)).humanCheckPassed === true, "check passes before revoke");
    assert((await revokeVerification(identity.id, "antibot", "test-revoke")) === true, "revoke succeeds");
    assert((await getCurrentHumanCheck(identity.id)).humanCheckPassed === false, "check drops after revoke");
    const rows = await listVerifications(identity.id);
    const antibot = rows.find((r) => r.method === "antibot");
    assert(antibot?.status === "revoked", "row marked revoked, not deleted");
    assert(antibot?.revokeReason === "test-revoke", "reason recorded");
    assert((await revokeVerification(identity.id, "antibot", "test-revoke-again")) === false, "nothing left to revoke");
  });

  await check(dbTestNames[3], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const wallet = "0x2222222222222222222222222222222222222222";
    createdWallets.push(wallet.toLowerCase());
    // Post-bar wallet (created now), sealed at 0.8, fresh score.
    await db.query(
      "INSERT INTO v2_users (address, score, is_verified, created_at, updated_at) VALUES ($1, $2, true, now(), now()) ON CONFLICT (address) DO UPDATE SET score = EXCLUDED.score, is_verified = true, updated_at = now()",
      [wallet.toLowerCase(), 0.8],
    );
    await linkAccount(identity.id, "wallet", hashSubject(wallet), maskAddress(wallet), { secret: wallet });
    await recordWalletVerification(identity.id, { score: 0.8, ageDays: 120, linkedVia: "test" });
    const tokenHash = hashTurnstileToken(`test-token-bar-${identity.id}`);
    createdTokenHashes.push(tokenHash);
    await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash });
    const state = await getVerificationState(identity.id);
    assert(state.walletLinked === true, "wallet linked from DB");
    assert(state.walletScore === 0.8, "score read from v2_users");
    assert(state.walletAgeDays === 120, "age read from wallet evidence row");
    assert(state.humanCheckPassed === true, "check read from antibot row");
    assert(state.verifiedHuman === true, "full bar met in DB");
    assert(state.state === "verified-human", "state is verified-human");
    assert(state.grandfathered === false, "post-bar wallet is not grandfathered");
  });

  await check(dbTestNames[4], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const tokenHash = hashTurnstileToken(`test-token-recompute-${identity.id}`);
    createdTokenHashes.push(tokenHash);
    await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash });
    await recomputeIdentityVerification(identity.id);
    const { rows } = await db.query<{
      verification_state: string;
      human_check_expires_at: Date | null;
      verified_human_since: Date | null;
    }>("SELECT verification_state, human_check_expires_at, verified_human_since FROM v2_identities WHERE id = $1", [identity.id]);
    assert(rows[0]?.verification_state === "human-check-passed", "cached state column updated");
    assert(rows[0]?.human_check_expires_at !== null, "cached expiry updated");
    assert(rows[0]?.verified_human_since === null, "no seal yet, so no since timestamp");
  });

  await check(dbTestNames[5], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const wallet = "0x3333333333333333333333333333333333333333";
    createdWallets.push(wallet.toLowerCase());
    await db.query(
      "INSERT INTO v2_users (address, score, is_verified, created_at, updated_at) VALUES ($1, $2, true, now(), now()) ON CONFLICT (address) DO UPDATE SET score = EXCLUDED.score, is_verified = true, updated_at = now()",
      [wallet.toLowerCase(), 0.8],
    );
    await linkAccount(identity.id, "wallet", hashSubject(wallet), maskAddress(wallet), { secret: wallet });
    await recordWalletVerification(identity.id, { score: 0.8, ageDays: 120, linkedVia: "test" });
    const { isVerificationRevokedForWalletAddress } = await import("../lib/verification");
    assert((await isVerificationRevokedForWalletAddress(wallet)) === false, "not revoked before unlink");
    assert((await revokeVerification(identity.id, "wallet", "wallet-unlinked")) === true, "wallet evidence revoked");
    assert((await isVerificationRevokedForWalletAddress(wallet)) === true, "revocation visible to Discord grant checks");
    const state = await getVerificationState(identity.id);
    assert(state.verifiedHuman === false, "seal drops with the revoked wallet evidence");
  });

  await cleanup();
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed > 0) process.exitCode = 1;
