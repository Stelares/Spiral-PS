/**
 * Making a ZK proof from the dashboard: the page policy that allows it,
 * and how the browser prover is called. No server and no database.
 *
 * Run: bun scripts/test-zk-dashboard.ts
 */
import { mock } from "bun:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { audienceToField } from "../lib/zk";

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

function scriptPolicy(url: string): string[] {
  const response = proxy(new NextRequest(url, { headers: { host: new URL(url).host } }));
  const csp = response.headers.get("content-security-policy") ?? "";
  return csp.split("; ").find((part) => part.startsWith("script-src"))?.split(" ") ?? [];
}

for (const url of [
  "https://app.spiralid.com/",
  "https://app.spiralid.com/pt-BR",
  "https://app.spiralid.com/es",
  "http://localhost:3000/dashboard",
  "http://localhost:3000/pt-BR/dashboard",
  "http://localhost:3000/es/dashboard",
]) {
  check(`${url} may run WebAssembly`, scriptPolicy(url).includes("'wasm-unsafe-eval'"), true);
}
for (const url of [
  "https://www.spiralid.com/",
  "https://www.spiralid.com/pt-BR",
  "https://www.spiralid.com/verify",
  "https://www.spiralid.com/connect/authorize",
  "https://docs.spiralid.com/",
  "https://support.spiralid.com/es",
  "http://localhost:3000/dashboard-other",
]) {
  const policy = scriptPolicy(url);
  check(`${url} may not`, [policy.length > 0, policy.includes("'wasm-unsafe-eval'")], [true, false]);
}
check(
  "no page may eval JavaScript",
  scriptPolicy("https://app.spiralid.com/").includes("'unsafe-eval'"),
  false,
);

const calls: unknown[][] = [];
mock.module("snarkjs", () => ({
  groth16: {
    fullProve: async (...args: unknown[]) => {
      calls.push(args);
      return { proof: {}, publicSignals: ["1", "2", "1", "3"] };
    },
  },
}));
const { ZkProveError, proveHuman } = await import("../lib/zk-prove");

await proveHuman("7", 2, 1, "my-discord");
check("the circuit gets the server's audience field", calls[0]?.[0], {
  secret: "7",
  band: 2,
  thresholdBand: 1,
  audience: audienceToField("my-discord"),
});
check("the prover starts no workers, which the page policy would block", calls[0]?.[5], { singleThread: true });

const RealModule = WebAssembly.Module;
WebAssembly.Module = class {
  constructor() {
    throw new Error("blocked by policy");
  }
} as unknown as typeof WebAssembly.Module;
const blocked = await proveHuman("7", 2, 1, "my-discord").catch((error: unknown) => error);
WebAssembly.Module = RealModule;
check(
  "a page without WebAssembly gets its own error, before any download",
  [blocked instanceof ZkProveError && blocked.code, calls.length],
  ["wasm-blocked", 1],
);

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll ZK dashboard checks passed");
