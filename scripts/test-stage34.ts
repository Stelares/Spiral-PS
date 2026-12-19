/**
 * Stages 3 + 4 — Node.js stability and database performance.
 * Pure unit/static tests, no network, no DB.
 * Verifies:
 *  - databaseUrl() prefers the Neon pooled (`-pooler`) endpoint when
 *    one is configured, and falls back to the first URL otherwise.
 *  - The DDL contains every Stage 4 index (additive, IF NOT EXISTS).
 *  - ensureSchema no longer awaits the short-code backfill (cold start):
 *    the backfill is fire-and-forget with a bounded batch.
 *  - instrumentation.ts registers unhandledRejection/uncaughtException
 *    handlers and exports onRequestError without throwing.
 *  - Heavy routes declare maxDuration = 30.
 * Run: bun scripts/test-stage34.ts
 */
import { readFileSync } from "node:fs";
import { databaseUrl } from "../lib/db";
import { register, onRequestError } from "../instrumentation";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}

const DB_ENV = [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
] as const;

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const saved = new Map<string, string | undefined>();
  for (const name of DB_ENV) {
    saved.set(name, process.env[name]);
    delete process.env[name];
  }
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// --- databaseUrl: pooled-endpoint preference -------------------------------
withEnv(
  {
    DATABASE_URL: "postgres://u:p@ep-abc-123.us-east-2.aws.neon.tech/db?sslmode=require",
    POSTGRES_PRISMA_URL:
      "postgres://u:p@ep-abc-123-pooler.us-east-2.aws.neon.tech/db?sslmode=require",
  },
  () => {
    check(
      "databaseUrl prefers -pooler endpoint",
      (databaseUrl() ?? "").includes("-pooler"),
      databaseUrl() ?? "undefined",
    );
  },
);
withEnv(
  {
    DATABASE_URL: "postgres://u:p@ep-abc-123.us-east-2.aws.neon.tech/db?sslmode=require",
  },
  () => {
    check(
      "databaseUrl falls back to the only configured URL",
      databaseUrl() ===
        "postgres://u:p@ep-abc-123.us-east-2.aws.neon.tech/db?sslmode=require",
    );
  },
);
withEnv({}, () => {
  check("databaseUrl returns undefined with no DB configured", databaseUrl() === undefined);
});

// --- Stage 4 indexes present in the DDL ------------------------------------
const dbSrc = readFileSync(new URL("../lib/db.ts", import.meta.url), "utf8");
const connectSrc = readFileSync(new URL("../lib/connect-server.ts", import.meta.url), "utf8");
const expectedIndexes: Array<[string, string]> = [
  ["v2_discord_grants_user_idx", dbSrc],
  ["v2_rate_limits_expires_idx", dbSrc],
  ["v2_revoked_sessions_expires_idx", dbSrc],
  ["v2_revoked_credentials_expires_idx", dbSrc],
  ["v2_zk_commitments_expires_idx", dbSrc],
  ["v2_stripe_orders_subscription_created_idx", dbSrc],
  ["v2_passes_public_idx", dbSrc],
  ["v2_social_passes_public_sealed_idx", dbSrc],
  ["v2_revoked_tokens_expires_idx", connectSrc],
];
for (const [name, src] of expectedIndexes) {
  check(
    `index ${name} exists (CREATE INDEX IF NOT EXISTS)`,
    src.includes(`CREATE INDEX IF NOT EXISTS ${name}`),
  );
}
check(
  "all new indexes are additive (IF NOT EXISTS, no DROP)",
  !/DROP\s+INDEX/i.test(dbSrc) && !/DROP\s+INDEX/i.test(connectSrc),
);

// --- Stage 3: backfill is non-blocking --------------------------------------
check(
  "ensureSchema does not await backfillShortCodes",
  !/\.then\(\(\) => backfillShortCodes/.test(dbSrc) &&
    !/await backfillShortCodes/.test(dbSrc),
);
check(
  "backfill runs in background with bounded batch",
  dbSrc.includes("void (async () =>") && dbSrc.includes("LIMIT 100"),
);
check(
  "backfill has an in-flight guard",
  dbSrc.includes("backfillRunning"),
);

// --- Stage 3: pool hardening -------------------------------------------------
check("pool sets idleTimeoutMillis", dbSrc.includes("idleTimeoutMillis: 10_000"));
check("pool sets allowExitOnIdle", dbSrc.includes("allowExitOnIdle: true"));
check("pool recycles connections (maxUses)", dbSrc.includes("maxUses: 7_500"));
check(
  "pool has an idle-error listener",
  dbSrc.includes('pool.on("error"'),
);

// --- Stage 3: schema DDL is cached, not re-run per request ------------------
const identitySrc = readFileSync(new URL("../lib/auth-identity.ts", import.meta.url), "utf8");
const oidcSrc = readFileSync(new URL("../lib/oidc.ts", import.meta.url), "utf8");
check(
  "ensureIdentitySchema caches its DDL",
  identitySrc.includes("spiralIdentitySchemaReady"),
);
check("ensureOidcSchema caches its DDL", oidcSrc.includes("spiralOidcSchemaReady"));

// --- Stage 3: instrumentation ------------------------------------------------
await register();
check(
  "register() installs an unhandledRejection handler",
  process.listenerCount("unhandledRejection") > 0,
);
check(
  "register() installs an uncaughtException handler",
  process.listenerCount("uncaughtException") > 0,
);
const rejectionHandlersBefore = process.listenerCount("unhandledRejection");
await register();
check(
  "register() is idempotent (no duplicate handlers)",
  process.listenerCount("unhandledRejection") === rejectionHandlersBefore,
);
check(
  "onRequestError logs without throwing",
  (() => {
    try {
      onRequestError(Object.assign(new Error("boom"), { digest: "abc" }), {
        method: "GET",
        url: "https://www.spiralid.com/api/verify/0xabc",
      });
      return true;
    } catch {
      return false;
    }
  })(),
);

// --- Stage 3: maxDuration on heavy routes ------------------------------------
const heavyRoutes = [
  "app/api/verify/[id]/route.ts",
  "app/api/zk/verify/route.ts",
  "app/api/auth/verify/route.ts",
  "app/api/pass/recheck/route.ts",
  "app/api/discord/interactions/route.ts",
  "app/api/stripe/webhook/route.ts",
];
for (const route of heavyRoutes) {
  const src = readFileSync(new URL(`../${route}`, import.meta.url), "utf8");
  check(`${route} declares maxDuration = 30`, src.includes("export const maxDuration = 30;"));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
