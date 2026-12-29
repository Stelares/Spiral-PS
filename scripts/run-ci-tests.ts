#!/usr/bin/env bun
/**
 * CI unit-test runner. Only scripts that need no local Next server
 * and no real database. Server-backed and DB-backed scripts stay
 * manual (see CONTRIBUTING.md).
 *
 * Run: bun scripts/run-ci-tests.ts
 */
import { spawnSync } from "node:child_process";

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
  "scripts/test-verify-api.ts",
  "scripts/test-sybil-cluster.ts",
  "scripts/test-sybil-config.ts",
  "scripts/test-funding-clusters.ts",
  "scripts/test-trust-v2-evidence.ts",
  "scripts/test-trust-shadow.ts",
  "scripts/test-session-security-2026-12-28.ts",
  "scripts/test-zk.ts",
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
  "scripts/test-basic-verification.ts",
  "scripts/test-dashboard-status.ts",
  "scripts/test-discord.ts",
  "scripts/test-stripe.ts",
  "scripts/test-stripe-sandbox.ts",
  "scripts/test-billing-plans.ts",
];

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
