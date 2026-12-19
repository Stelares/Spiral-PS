/**
 * Wallet-age source — live validation on public RPCs.
 *
 * Validates lib/wallet-age.ts (first-sent-tx binary search over
 * public Ethereum RPCs) against addresses with known history:
 *  - a long-lived public address (used in test-score.ts): age must
 *    be known and large (> 300 days — the address has years of
 *    history; the exact number is not asserted, only the magnitude);
 *  - a fresh throwaway wallet: null (never sent an Ethereum tx);
 *  - determinism: the same address twice gives the same age
 *    (second call served from the 24 h cache).
 *
 * No private data: only the same public addresses test-score.ts
 * already uses. Prints the measured ages; exit code reflects checks.
 *
 * Run: bun scripts/validate-wallet-age.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lookupWalletAgeDays, lookupWalletAgeDaysMultiChain } from "../lib/wallet-age";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else {
    failed++;
    process.exitCode = 1;
  }
}

const KNOWN = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"; // long-lived public address
const t0 = Date.now();
const knownAge = await lookupWalletAgeDays(KNOWN);
console.log(`REAL long-lived address: ageDays=${knownAge} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
check("long-lived address has a known age", knownAge !== null, `age=${knownAge}`);
check("long-lived address age is large (> 300d)", knownAge !== null && knownAge > 300, `age=${knownAge}`);

const t1 = Date.now();
const knownAgain = await lookupWalletAgeDays(KNOWN);
console.log(`REAL long-lived address (2nd call, cached): ageDays=${knownAgain} (${((Date.now() - t1) / 1000).toFixed(1)}s)`);
check("age is deterministic across calls", knownAgain === knownAge, `${knownAge} vs ${knownAgain}`);

const fresh = privateKeyToAccount(generatePrivateKey()).address;
const freshAge = await lookupWalletAgeDays(fresh);
console.log(`REAL fresh throwaway wallet: ageDays=${freshAge}`);
check("fresh wallet age is null (unknown, never sent)", freshAge === null, `age=${freshAge}`);

// --- multi-chain: earliest first activity across 5 chains ---------------
const t2 = Date.now();
const knownMulti = await lookupWalletAgeDaysMultiChain(KNOWN);
console.log(`REAL long-lived address (multi-chain): ageDays=${knownMulti} (${((Date.now() - t2) / 1000).toFixed(1)}s)`);
check("multi-chain age is known", knownMulti !== null, `age=${knownMulti}`);
check("multi-chain age is large (> 300d)", knownMulti !== null && knownMulti > 300, `age=${knownMulti}`);
check(
  "multi-chain age is never younger than the Ethereum-only age",
  knownMulti !== null && knownAge !== null && knownMulti >= knownAge,
  `multi=${knownMulti} eth=${knownAge}`,
);
const freshMulti = await lookupWalletAgeDaysMultiChain(fresh);
console.log(`REAL fresh throwaway wallet (multi-chain): ageDays=${freshMulti}`);
check("multi-chain fresh wallet age is null", freshMulti === null, `age=${freshMulti}`);

console.log(`\n${passed} passed, ${failed} failed — wallet-age source validation`);
