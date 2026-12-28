/**
 * Per-app / per-action nullifier tests (Area 2).
 * No network, no DB. The Poseidon derivation runs locally
 * (circomlibjs), the replay store is the in-memory mirror of the
 * production first-write-wins INSERT.
 * Run: bun scripts/test-nullifier.ts
 */
import { createHash } from "node:crypto";
import { AUDIENCE_RE } from "../lib/credential";
import {
  computeNullifier,
  computeScopedNullifier,
  createNullifierReplayStore,
  nullifierHash,
  randomZkSecret,
} from "../lib/zk";
import {
  APP_ID_RE,
  composeScopedAudience,
  isPlainAudience,
  isScopedAudience,
  parseScopedAudience,
  PLAIN_AUDIENCE_RE,
} from "../lib/zk-audience";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

// --- the composed-audience format ---

check(
  "compose joins app and action with a dot",
  composeScopedAudience("myapp", "vote") === "myapp.vote",
);
check(
  "compose is deterministic",
  composeScopedAudience("myapp", "vote") === composeScopedAudience("myapp", "vote"),
);
check(
  "different app gives a different audience",
  composeScopedAudience("app-a", "vote") !== composeScopedAudience("app-b", "vote"),
);
check(
  "different action gives a different audience",
  composeScopedAudience("myapp", "vote") !== composeScopedAudience("myapp", "claim"),
);
check(
  "composed audience passes AUDIENCE_RE",
  AUDIENCE_RE.test(composeScopedAudience("myapp", "vote")),
);
check(
  "composed audience passes PLAIN_AUDIENCE_RE",
  isPlainAudience(composeScopedAudience("my-app_1", "action_2")),
);
check(
  "segments allow dash and underscore",
  composeScopedAudience("my-app_1", "do_thing-2") === "my-app_1.do_thing-2",
);
check(
  "33-char app id rejected",
  throws(() => composeScopedAudience("a".repeat(33), "vote")),
);
check("empty app id rejected", throws(() => composeScopedAudience("", "vote")));
check("empty action id rejected", throws(() => composeScopedAudience("myapp", "")));
check("app id with a dot rejected", throws(() => composeScopedAudience("my.app", "vote")));
check("action id with a dot rejected", throws(() => composeScopedAudience("myapp", "vo.te")));
check("app id with a space rejected", throws(() => composeScopedAudience("my app", "vote")));
check("app id with a colon rejected", throws(() => composeScopedAudience("my:app", "vote")));
check(
  "two 32-char segments rejected (65 chars, over the 64 cap)",
  throws(() => composeScopedAudience("a".repeat(32), "b".repeat(32))),
);
check(
  "31-char segments compose (63 chars, under the cap)",
  composeScopedAudience("a".repeat(31), "b".repeat(31)).length === 63,
);

// --- strict parse ---

const parsed = parseScopedAudience("myapp.vote");
check(
  "parse round-trips the composed audience",
  parsed?.appId === "myapp" && parsed?.actionId === "vote",
);
check("parse rejects a plain audience (no dot)", parseScopedAudience("my-discord") === null);
check("parse rejects three segments", parseScopedAudience("a.b.c") === null);
check("parse rejects a trailing dot", parseScopedAudience("myapp.") === null);
check("parse rejects a leading dot", parseScopedAudience(".vote") === null);
check("parse rejects an empty string", parseScopedAudience("") === null);
check(
  "parse rejects a segment with a space",
  parseScopedAudience("my app.vote") === null,
);
check("isScopedAudience true for a scoped audience", isScopedAudience("myapp.vote"));
check("isScopedAudience false for a plain audience", !isScopedAudience("my-discord"));
check("isScopedAudience false for three segments", !isScopedAudience("a.b.c"));

// --- PLAIN_AUDIENCE_RE stays in sync with AUDIENCE_RE ---

const audienceVectors = [
  "my-discord",
  "my.discord",
  "my_discord-1",
  "a",
  "A".repeat(64),
  "A".repeat(65),
  "",
  " leading",
  "trailing ",
  "has space",
  "has/slash",
  "has:colon",
  "myapp.vote",
  "0x123",
];
check(
  "PLAIN_AUDIENCE_RE agrees with AUDIENCE_RE on every vector",
  audienceVectors.every((v) => PLAIN_AUDIENCE_RE.test(v) === AUDIENCE_RE.test(v)),
);
check("APP_ID_RE rejects dots (the separator stays unambiguous)", !APP_ID_RE.test("my.app"));

// --- scoped nullifier derivation (through the existing computeNullifier) ---

const secret = randomZkSecret();
const scoped = await computeScopedNullifier(secret, "myapp", "vote");
check(
  "scoped nullifier goes through computeNullifier for the composed audience",
  scoped.nullifier === (await computeNullifier(secret, "myapp.vote")),
);
check("scoped result carries the composed audience verbatim", scoped.audience === "myapp.vote");
check(
  "scoped nullifier is deterministic per (secret, app, action)",
  (await computeScopedNullifier(secret, "myapp", "vote")).nullifier === scoped.nullifier,
);
check(
  "scoped nullifier differs per app",
  (await computeScopedNullifier(secret, "otherapp", "vote")).nullifier !== scoped.nullifier,
);
check(
  "scoped nullifier differs per action",
  (await computeScopedNullifier(secret, "myapp", "claim")).nullifier !== scoped.nullifier,
);
check(
  "scoped nullifier differs per secret",
  (await computeScopedNullifier(randomZkSecret(), "myapp", "vote")).nullifier !== scoped.nullifier,
);
check(
  "scoped nullifier differs from the plain-audience nullifier",
  scoped.nullifier !== (await computeNullifier(secret, "myapp")),
);
check(
  "scoped nullifier differs from the plain dotted-audience nullifier for another audience",
  scoped.nullifier !== (await computeNullifier(secret, "myapp.claim")),
);

// --- replay semantics: first-write-wins, in-memory mirror of the SQL ---

const store = createNullifierReplayStore();
const hash = nullifierHash(scoped.nullifier);
check("first record of a hash wins", store.record(hash) === true);
check("second record of the same hash loses", store.record(hash) === false);
check("third record of the same hash still loses", store.record(hash) === false);
check("store reports the hash as used", store.has(hash) === true);
check("store reports an unseen hash as unused", store.has(nullifierHash("other")) === false);
check(
  "a different hash records fine",
  store.record(nullifierHash("other")) === true && store.size === 2,
);

// --- nullifierHash domain separator, unchanged ---

const expectedHash = createHash("sha256")
  .update("spiral-id-zk-nullifier-v1\nabc", "utf8")
  .digest("hex");
check(
  "nullifierHash still uses the spiral-id-zk-nullifier-v1 separator",
  nullifierHash("abc") === expectedHash,
);
check(
  "nullifierHash is 64 lowercase hex",
  /^[0-9a-f]{64}$/.test(nullifierHash("abc")),
);

console.log(`\n${passed}/${total} nullifier checks passed`);
