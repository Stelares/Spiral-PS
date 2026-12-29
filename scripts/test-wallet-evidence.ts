#!/usr/bin/env bun
/**
 * How wallet evidence rows combine into the verification state: the
 * known wallet age and the end of the legacy seal. Runs the real
 * getVerificationState over the shared fake database; no server, no
 * database, no network.
 *
 * Run: bun scripts/test-wallet-evidence.ts
 */
import { installFakeDb } from "./test-fake-db";

const db = installFakeDb();
const {
  SIGN_IN_KEEPS_STALE_LEGACY_SEAL,
  VERIFIED_HUMAN_BAR_SINCE,
  getVerificationState,
  signInEndsLegacySeal,
} = await import("../lib/verification");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * DAY);

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, extra = "") {
  if (condition) passed++;
  else {
    failed++;
    process.exitCode = 1;
  }
  console.log(`${condition ? "ok" : "FAIL"} - ${name}${extra ? ` (${extra})` : ""}`);
}

interface Row { daysAgo: number; ageDays?: number; revalidatedAfterStale?: boolean; status?: string }
let counter = 0;
async function stateFor(opts: { rows: Row[]; links?: number[]; humanCheck?: boolean; firstSeen?: Date }) {
  const identityId = `identity-${++counter}`;
  const address = `0x${counter.toString(16).padStart(40, "0")}`;
  db.seedPass(`spiral_${counter}`, { address, score: 0.8, isVerified: true, createdAt: opts.firstSeen ?? new Date(NOW), updatedAt: ago(1) });
  db.seedWalletVerification(address, { identityId, humanCheckExpiresAt: opts.humanCheck === false ? null : new Date(NOW + 10 * DAY) });
  db.linkedWallets.set(identityId, (opts.links ?? [60]).map(ago));
  const antibot = (db.verificationRows.get(identityId) ?? []).filter((row) => row.method === "antibot");
  db.verificationRows.set(identityId, [
    ...antibot,
    ...opts.rows.map((row, index) => ({
      id: `${identityId}-${index}`,
      identity_id: identityId,
      method: "wallet",
      provider: "evm",
      status: row.status ?? "passed",
      evidence: {
        ...(row.ageDays !== undefined ? { ageDays: row.ageDays } : {}),
        ...(row.revalidatedAfterStale ? { revalidatedAfterStale: true } : {}),
      },
      passed_at: ago(row.daysAgo),
      expires_at: null,
      revoked_at: null,
      revoke_reason: null,
    })),
  ]);
  return getVerificationState(identityId, NOW);
}

// --- Known wallet age ----------------------------------------------------------
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 200 }, { daysAgo: 1 }] });
  check("a lookup without an answer keeps the known age", s.walletAgeDays === 200 && s.verifiedHuman, `${s.walletAgeDays}`);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 200 }, { daysAgo: 1, ageDays: 30 }] });
  check("a partial lookup does not lower the known age", s.walletAgeDays === 200 && s.verifiedHuman, `${s.walletAgeDays}`);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 40 }, { daysAgo: 1, ageDays: 120 }] });
  check("a higher new age is used", s.walletAgeDays === 120, `${s.walletAgeDays}`);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 40 }, { daysAgo: 1 }] });
  check("the 90-day floor still applies, with no days added", s.walletAgeDays === 40 && !s.verifiedHuman && s.missing.join() === "wallet-age", `${s.walletAgeDays}`);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10 }, { daysAgo: 1 }] });
  check("an age never recorded stays unknown", s.walletAgeDays === null && !s.verifiedHuman);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 90, ageDays: 900 }, { daysAgo: 1 }], links: [60] });
  check("an age from before this wallet was linked is not used", s.walletAgeDays === null && !s.verifiedHuman);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 900 }, { daysAgo: 1 }], links: [60, 20] });
  check("with two linked wallets only the newest row counts", s.walletAgeDays === null && !s.verifiedHuman);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 900, status: "revoked" }, { daysAgo: 1 }] });
  check("a revoked row is not used", s.walletAgeDays === null && !s.verifiedHuman);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 900 }, { daysAgo: 1, status: "revoked" }] });
  check("a revoked wallet has no seal", !s.verifiedHuman);
}

// --- Legacy seal -----------------------------------------------------------------
const legacy = new Date(VERIFIED_HUMAN_BAR_SINCE.getTime() - 30 * DAY);
{
  const s = await stateFor({ rows: [{ daysAgo: 1 }], humanCheck: false, firstSeen: legacy });
  check("a legacy seal with a recent score stands", s.grandfathered && s.verifiedHuman);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, revalidatedAfterStale: true }, { daysAgo: 1 }], humanCheck: false, firstSeen: legacy });
  check("once ended, a legacy seal does not return at the next sign-in", !s.grandfathered && !s.verifiedHuman);
}
{
  const s = await stateFor({ rows: [{ daysAgo: 10, ageDays: 200, revalidatedAfterStale: true }, { daysAgo: 1 }], firstSeen: legacy });
  check("the current bar still earns the seal after that", !s.grandfathered && s.verifiedHuman);
}

// --- The sign-in decision, both answers --------------------------------------------
check("default: the documented rule", SIGN_IN_KEEPS_STALE_LEGACY_SEAL === false);
check("documented rule: a stale score ends the legacy seal", signInEndsLegacySeal(ago(91), NOW, false));
check("documented rule: a recent score does not", !signInEndsLegacySeal(ago(89), NOW, false));
check("alternative: sign-in never ends it", !signInEndsLegacySeal(ago(91), NOW, true) && !signInEndsLegacySeal(ago(89), NOW, true));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
