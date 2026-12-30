#!/usr/bin/env bun
/**
 * CI unit-test runner. Only scripts that need no local Next server
 * and no real database. The rest stay manual: MANUAL below gives the
 * reason for each one.
 *
 * Run: bun scripts/run-ci-tests.ts
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const tests = [
  "scripts/test-p1p2-fixes.ts",
  "scripts/test-p2-batch-a.ts",
  "scripts/test-plans.ts",
  "scripts/test-trust-engine.ts",
  "scripts/test-nullifier.ts",
  "scripts/test-shield.ts",
  "scripts/test-i18n-coverage.ts",
  "scripts/test-stage34.ts",
  "scripts/test-optional-signals.ts",
  "scripts/test-sdk.ts",
  "scripts/test-score-transparency.ts",
  "scripts/test-demo-breakdown.ts",
  "scripts/test-discord-basic-wiring.ts",
  "scripts/test-discord-link.ts",
  "scripts/test-discord-role-expiry.ts",
  "scripts/test-anomaly.ts",
  "scripts/test-webhooks.ts",
  "scripts/test-webhook-queue-db.ts",
  "scripts/test-webhook-drain.ts",
  "scripts/test-verify-api.ts",
  "scripts/test-sybil-cluster.ts",
  "scripts/test-sybil-config.ts",
  "scripts/test-funding-clusters.ts",
  "scripts/test-trust-v2-evidence.ts",
  "scripts/test-trust-shadow.ts",
  "scripts/test-public-pass-lookup.ts",
  "scripts/test-session-security-2026-12-28.ts",
  "scripts/test-sign-in-nonces.ts",
  "scripts/test-wallet-evidence.ts",
  "scripts/test-zk.ts",
  "scripts/test-zk-registry.ts",
  "scripts/test-zk-dashboard.ts",
  "scripts/test-connect.ts",
  "scripts/test-connect-consent.ts",
  "scripts/test-credential.ts",
  "scripts/test-shadow-experimental.ts",
  "scripts/test-v2-calibration.ts",
  "scripts/test-social.ts",
  "scripts/test-wallet-sign.ts",
  "scripts/test-chain-adapter.ts",
  "scripts/test-history-alchemy.ts",
  "scripts/test-solana-shadow.ts",
  "scripts/test-stage1-stage2.ts",
  "scripts/test-reputation.ts",
  "scripts/test-explorer.ts",
  "scripts/test-discord-deep-link.ts",
  "scripts/test-human-check-evidence.ts",
  "scripts/test-wallet-detect.ts",
  "scripts/test-score.ts",
  "scripts/test-human-check.ts",
  "scripts/test-pass-qr.ts",
  "scripts/test-oidc.ts",
  "scripts/test-p2-5-p2-6-p2-11.ts",
  "scripts/test-verification-state.ts",
  "scripts/test-auth-identity.ts",
  "scripts/test-passkey.ts",
  "scripts/test-sign-in-methods.ts",
  "scripts/test-account-changes.ts",
  "scripts/test-basic-verification.ts",
  "scripts/test-dashboard-status.ts",
  "scripts/test-discord.ts",
  "scripts/test-connect-e2e.ts",
  "scripts/test-health-samples.ts",
  "scripts/test-stripe.ts",
  "scripts/test-stripe-sandbox.ts",
  "scripts/test-billing-plans.ts",
  "scripts/test-shield-integration.ts",
  "scripts/test-verify-api-fixes.ts",
  "scripts/test-webhook-drain.ts",
  "scripts/test-webhook-queue-db.ts",
  "scripts/test-locale-routing.ts",
  "scripts/test-status-and-error-screens.ts",
  "scripts/test-write-target.ts",
];

/** Scripts that cannot run here, and why. */
const MANUAL: Record<string, string> = {
  "scripts/test-admin-auth.ts": "starts its own Next dev server",
  "scripts/test-dashboard-sections.ts": "needs a running local dev server",
  "scripts/test-pricing-modal.ts": "needs a running local dev server",
  "scripts/test-verify-identity.ts": "needs a running local dev server",
  "scripts/test-hash-migration.ts": "needs a local Postgres database",
  "scripts/test-connect-refresh-db.ts": "needs a local Postgres database",
  "scripts/test-zk-full-tmp.ts": "needs a running server with a database; writes rows",
  "scripts/test-zk-live.ts": "needs a deployed host, passed as an argument",
  "scripts/test-fake-db.ts": "shared helper, not a test",
};

// A test nobody runs goes stale without anyone noticing, so name any
// script that is in neither list.
const listed = new Set([...tests, ...Object.keys(MANUAL)]);
const unlisted = readdirSync("scripts")
  .filter((file) => /^test-.*(?<!\.d)\.tsx?$/.test(file))
  .map((file) => `scripts/${file}`)
  .filter((file) => !listed.has(file));
if (unlisted.length > 0) {
  console.warn(`WARNING: in neither the CI list nor MANUAL: ${unlisted.join(", ")}`);
}

let failed = 0;
for (const test of tests) {
  console.log(`\n===== ${test} =====`);
  const result = spawnSync("bun", [test], { stdio: "inherit" });
  if (result.status !== 0) {
    failed++;
    console.error(`FAIL ${test} (exit ${result.status ?? "null"})`);
  }
}

if (failed > 0) {
  console.error(`\n${failed}/${tests.length} CI test scripts failed`);
  process.exit(1);
}
console.log(`\n${tests.length}/${tests.length} CI test scripts passed`);
