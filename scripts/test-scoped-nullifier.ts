/**
 * Per-app / per-action nullifier scope tests.
 * Run: bun scripts/test-scoped-nullifier.ts
 *
 * Covers derivation, uniqueness, domain separation, and the verify
 * audience resolver. Circuit proving stays in scripts/test-zk.ts;
 * these checks prove the scoped audience is a valid circuit audience
 * and that different (app, action) pairs cannot collide.
 */
import { AUDIENCE_RE } from "../lib/credential";
import { scopedAudience as sdkScopedAudience } from "../sdk/nullifier";
import { audienceToField, computeNullifier, nullifierHash, randomZkSecret } from "../lib/zk";
import {
  resolveVerifyAudience,
  scopedAudience,
} from "../lib/scoped-nullifier";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const a = scopedAudience("discord", "claim-role");
const b = scopedAudience("discord", "claim-role");
const c = scopedAudience("discord", "enter-giveaway");
const d = scopedAudience("guildxyz", "claim-role");

check("scoped audience is deterministic", a === b);
check("scoped audience matches AUDIENCE_RE", AUDIENCE_RE.test(a), a);
check("different action → different audience", a !== c);
check("different app → different audience", a !== d);
check("scoped audience is 33 chars", a.length === 33);
check("scoped audience starts with s", a.startsWith("s"));

let threw = false;
try {
  scopedAudience("bad id", "claim");
} catch {
  threw = true;
}
check("invalid appId is rejected", threw);

const resolved = resolveVerifyAudience({ appId: "discord", actionId: "claim-role" });
check("resolver accepts appId+actionId", resolved.audience === a && resolved.appId === "discord");

const legacy = resolveVerifyAudience({ audience: "test-community" });
check("resolver accepts legacy audience", legacy.audience === "test-community" && legacy.appId === null);

let mismatch = false;
try {
  resolveVerifyAudience({ audience: "test-community", appId: "discord", actionId: "claim-role" });
} catch {
  mismatch = true;
}
check("resolver rejects audience that does not match the scope", mismatch);

let missing = false;
try {
  resolveVerifyAudience({ appId: "discord" });
} catch {
  missing = true;
}
check("resolver requires both appId and actionId", missing);

const secret = randomZkSecret();
const n1 = await computeNullifier(secret, a);
const n1b = await computeNullifier(secret, a);
const n2 = await computeNullifier(secret, c);
const n3 = await computeNullifier(secret, d);
check("circuit nullifier is deterministic for a scope", n1 === n1b);
check("circuit nullifier differs per action", n1 !== n2);
check("circuit nullifier differs per app", n1 !== n3);
check("scoped audience hashes to a field element", /^[0-9]+$/.test(audienceToField(a)));

const otherSecret = randomZkSecret();
check(
  "different identity → different nullifier for the same scope",
  (await computeNullifier(otherSecret, a)) !== n1,
);

check("SDK scoped audience matches the server helper", (await sdkScopedAudience("discord", "claim-role")) === a);
check("nullifier hash is deterministic", nullifierHash(n1) === nullifierHash(n1b));
check("nullifier hash differs across actions (replay scope)", nullifierHash(n1) !== nullifierHash(n2));

console.log(`\n${passed}/${total} scoped-nullifier checks passed`);
