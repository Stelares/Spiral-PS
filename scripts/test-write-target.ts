/**
 * End-to-end scripts that write rows must not reach a remote host by
 * default. The scripts are read, never run, so this test sends nothing.
 *
 * Run: bun scripts/test-write-target.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveWriteTarget } from "./write-target";

const here = dirname(fileURLToPath(import.meta.url));
let failed = 0;
function check(name: string, condition: boolean) {
  console.log(`${condition ? "ok" : "FAIL"} - ${name}`);
  if (!condition) failed++;
}
const refused = (env: Record<string, string>) => resolveWriteTarget(env) instanceof Error;
const PROD = "https://www.spiralid.com";

check("default target is local", resolveWriteTarget({}) === "http://localhost:3000");
check("local port accepted", resolveWriteTarget({ TEST_BASE_URL: "http://127.0.0.1:3400/x" }) === "http://127.0.0.1:3400");
check("local subdomain accepted", resolveWriteTarget({ TEST_BASE_URL: "http://app.localhost:3000" }) === "http://app.localhost:3000");
check("production refused", refused({ TEST_BASE_URL: PROD }));
check("a generic yes is not enough", refused({ TEST_BASE_URL: PROD, ALLOW_REMOTE_WRITES: "1" }));
check("opt-in for another host is not enough", refused({ TEST_BASE_URL: PROD, ALLOW_REMOTE_WRITES: "preview.example" }));
check("opt-in alone does not change the target", resolveWriteTarget({ ALLOW_REMOTE_WRITES: "www.spiralid.com" }) === "http://localhost:3000");
check("exact host opt-in works", resolveWriteTarget({ TEST_BASE_URL: PROD, ALLOW_REMOTE_WRITES: "www.spiralid.com" }) === PROD);
check("lookalike local host refused", refused({ TEST_BASE_URL: "http://localhost.example" }));
check("host hidden after credentials refused", refused({ TEST_BASE_URL: "http://localhost@www.spiralid.com" }));
check("malformed URL refused", refused({ TEST_BASE_URL: "www.spiralid.com" }));
check("other protocols refused", refused({ TEST_BASE_URL: "file:///tmp" }));

for (const file of ["e2e-prod-check.ts", "e2e-dashboard-check.ts", "test-zk-full-tmp.ts"]) {
  const source = readFileSync(join(here, file), "utf8");
  check(`${file} takes its target from the guard`, /const BASE\s*=\s*requireWriteTarget\(\)/.test(source));
}
const hardcoded = readdirSync(here, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .filter((file) =>
    /const BASE\w*\s*=\s*["'`]https:\/\//.test(readFileSync(join(here, file), "utf8")),
  );
check(`no script hardcodes a remote base URL ${hardcoded.join(" ")}`, hardcoded.length === 0);

if (failed > 0) process.exit(1);
