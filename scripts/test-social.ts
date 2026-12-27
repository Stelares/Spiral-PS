/**
 * Tests for the no-wallet (social) verification path — pure logic, no
 * Discord account, no network, no secrets, no database by default.
 *
 * The DB integration block at the bottom only runs when
 * RUN_SOCIAL_DB_TESTS=1 (it writes throwaway rows for one synthetic
 * Discord user id). Never point it at production without the cleanup
 * script (scripts/cleanup-test-rows.sql).
 *
 * Numbers after the 2026-12-17 study (estudo-social-verify):
 * age 12 (was 18), roles 4 counted-only (was 8), seal 28 (was 30),
 * floors 180d/60d (was 90d/30d), re-verify 30d (was 90d), velocity
 * 3/day + 2/hour (was 5/day + 3/hour), partial reads lower the score
 * only after a 7-day grace without a complete read.
 *
 * Run: bun scripts/test-social.ts
 */
import { createHash } from "node:crypto";
import { discordDbHash } from "../lib/crypto";
import { meetsThreshold } from "../lib/discord";
import {
  SOCIAL_GUILD_WAVE_DAY_LIMIT,
  SOCIAL_GUILD_WAVE_HOUR_LIMIT,
} from "../lib/abuse";
import {
  SOCIAL_MAX_POINTS,
  SOCIAL_MIN_ACCOUNT_DAYS,
  SOCIAL_MIN_GROUPS,
  SOCIAL_MIN_GUILD_DAYS,
  SOCIAL_PARTIAL_GRACE_DAYS,
  SOCIAL_PROVIDERS,
  SOCIAL_REVERIFY_DAYS,
  SOCIAL_SEAL_POINTS,
  accountAgePoints,
  boostingPoints,
  discordAccountCreatedAt,
  guildAgePoints,
  guildRolePoints,
  isSocialStale,
  meetsSocialThreshold,
  partialReadLowers,
  scoreSocial,
} from "../lib/social";
import {
  SOCIAL_FP_DAY_LIMIT,
  SOCIAL_FP_HOUR_LIMIT,
  SOCIAL_IP_DAY_LIMIT,
  SOCIAL_IP_HOUR_LIMIT,
  validFingerprint,
} from "../lib/abuse";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}`);
  }
}

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

// --- Snowflake account age: verifiable, cannot be backdated. ---
const oldId = "100000000000000000";
const newId = "900000000000000000";
const oldCreated = discordAccountCreatedAt(oldId);
const newCreated = discordAccountCreatedAt(newId);
check("snowflake decodes to a date after the Discord epoch", !!oldCreated && oldCreated.getTime() >= 1_420_070_400_000);
check("snowflake decodes to a date not in the future", !!newCreated && newCreated.getTime() <= Date.now());
check("larger snowflake is a newer account", !!oldCreated && !!newCreated && oldCreated.getTime() < newCreated.getTime());
check("garbage id rejected", discordAccountCreatedAt("not-an-id") === null);
check("short id rejected", discordAccountCreatedAt("123") === null);
check("empty id rejected", discordAccountCreatedAt("") === null);

// --- Tier boundaries (auditable, no smooth curve). ---
// Account age: an aged account costs US$ 0.69-11 on the open market,
// so the max is 12 — it must never carry the seal alone.
check("account age 29d = 0", accountAgePoints(29) === 0);
check("account age 30d = 3", accountAgePoints(30) === 3);
check("account age 89d = 3", accountAgePoints(89) === 3);
check("account age 90d = 6", accountAgePoints(90) === 6);
check("account age 179d = 6", accountAgePoints(179) === 6);
check("account age 180d = 9", accountAgePoints(180) === 9);
check("account age 364d = 9", accountAgePoints(364) === 9);
check("account age 365d = 12", accountAgePoints(365) === 12);
check("account age max is 12", accountAgePoints(5000) === 12);
check("guild age 6d = 0", guildAgePoints(6) === 0);
check("guild age 7d = 3", guildAgePoints(7) === 3);
check("guild age 29d = 3", guildAgePoints(29) === 3);
check("guild age 30d = 6", guildAgePoints(30) === 6);
check("guild age 89d = 6", guildAgePoints(89) === 6);
check("guild age 90d = 12", guildAgePoints(90) === 12);
check("guild age max is 12", guildAgePoints(5000) === 12);
// Roles: COUNTED roles only (non-managed, excluding the Verified Human
// role — see getGuildMemberProfile). Capped at 4: Discord cannot tell
// an earned role from a reaction role handed to everyone.
check("0 roles = 0", guildRolePoints(0) === 0);
check("1 role = 2", guildRolePoints(1) === 2);
check("2 roles = 4", guildRolePoints(2) === 4);
check("3 roles = 4", guildRolePoints(3) === 4);
check("roles max is 4", guildRolePoints(50) === 4);
check("boosting = 3", boostingPoints(true) === 3);
check("not boosting = 0", boostingPoints(false) === 0);

// --- The seal: points + groups + floors. No single signal seals. ---
const agedAlone = scoreSocial({ accountCreatedAt: daysAgo(800), guildJoinedAt: null, roleCount: null });
check("aged account alone: 12 pts, not sealed", agedAlone.points === 12 && !agedAlone.sealed);
check("aged account alone: 1 group", agedAlone.groups === 1);

const agedPlusGuild = scoreSocial({ accountCreatedAt: daysAgo(800), guildJoinedAt: daysAgo(200), roleCount: 0 });
check("aged + long guild = 24 pts but only 2 groups -> NOT sealed", agedPlusGuild.points === 24 && !agedPlusGuild.sealed);

const typicalGamer = scoreSocial({ accountCreatedAt: daysAgo(400), guildJoinedAt: daysAgo(100), roleCount: 2 });
check("typical gamer 12+12+4 = 28, 3 groups -> sealed", typicalGamer.points === 28 && typicalGamer.sealed);
check("typical gamer score is 0.28", typicalGamer.score === 0.28);

const freshAccount = scoreSocial({ accountCreatedAt: daysAgo(10), guildJoinedAt: daysAgo(200), roleCount: 5, isBoosting: true });
check("fresh account maxes at 19 even with everything else", freshAccount.points === 19 && !freshAccount.sealed);
check("fresh account fails the 180d floor", (freshAccount.floors.accountDays ?? 0) < SOCIAL_MIN_ACCOUNT_DAYS);

const shortGuild = scoreSocial({ accountCreatedAt: daysAgo(400), guildJoinedAt: daysAgo(40), roleCount: 2 });
check("account 400d + guild 40d fails the 60d guild floor", !shortGuild.sealed);

const maxed = scoreSocial({ accountCreatedAt: daysAgo(800), guildJoinedAt: daysAgo(300), roleCount: 5, isBoosting: true });
check("maxed signals total 31, under the 40 cap", maxed.points === 31 && maxed.points <= SOCIAL_MAX_POINTS);
check("maxed signals sealed", maxed.sealed);

const partial = scoreSocial({ accountCreatedAt: daysAgo(400), guildJoinedAt: null, roleCount: null });
check("partial read is marked incomplete", !partial.complete);
check("partial read flags unavailable signals", partial.breakdown.some((s) => s.unavailable));
check("complete read is marked complete", typicalGamer.complete);

const linked = typicalGamer.breakdown.find((s) => s.id === "linked-accounts");
check("linked accounts score 0 and are flagged unavailable (no OAuth yet)", linked?.points === 0 && linked?.unavailable === true);

check("seal bar is 28", SOCIAL_SEAL_POINTS === 28);
check("social cap is 40, below the 50 wallet seal", SOCIAL_MAX_POINTS === 40 && SOCIAL_MAX_POINTS < 50);
check("28 meets the social bar", meetsSocialThreshold(28));
check("27 fails the social bar", !meetsSocialThreshold(27));
check("seal needs 3 groups", SOCIAL_MIN_GROUPS === 3);
check("account floor is 180 days", SOCIAL_MIN_ACCOUNT_DAYS === 180);
check("guild floor is 60 days", SOCIAL_MIN_GUILD_DAYS === 60);

// --- Re-verification window: 30 days, partial grace 7 days. ---
check("reverify window is 30 days", SOCIAL_REVERIFY_DAYS === 30);
check("31 days ago is stale", isSocialStale(daysAgo(31)));
check("10 days ago is fresh", !isSocialStale(daysAgo(10)));
check("null date is stale", isSocialStale(null));
check("partial grace is 7 days", SOCIAL_PARTIAL_GRACE_DAYS === 7);
check("partial lowers with no complete read ever", partialReadLowers(null));
check("partial lowers when last complete read is 8 days ago", partialReadLowers(daysAgo(8)));
check("partial does NOT lower when last complete read is 3 days ago", !partialReadLowers(daysAgo(3)));
check("partial lowers on an invalid last-complete date", partialReadLowers("not-a-date"));

// --- Providers: only Discord is configured; X/Telegram are not. ---
check(
  "discord is the only configured social provider",
  SOCIAL_PROVIDERS.filter((p) => p.configured).map((p) => p.id).join(",") === "discord",
);
check(
  "x and telegram are listed as not configured, with reasons",
  SOCIAL_PROVIDERS.filter((p) => !p.configured).every((p) => p.note.length > 20),
);

// --- Abuse: fingerprint shape + velocity caps + guild wave. ---
const fp = createHash("sha256").update("test-parts").digest("hex");
check("fingerprint is 64-hex sha256", /^[0-9a-f]{64}$/.test(fp));
check("valid fingerprint accepted", validFingerprint(fp) === fp);
check("short fingerprint rejected", validFingerprint("abcd") === null);
check("non-hex fingerprint rejected", validFingerprint("z".repeat(64)) === null);
check("uppercase fingerprint rejected", validFingerprint(fp.toUpperCase()) === null);
check("non-string fingerprint rejected", validFingerprint(123) === null);
check("ip day cap is 3", SOCIAL_IP_DAY_LIMIT === 3);
check("ip hour cap is 2", SOCIAL_IP_HOUR_LIMIT === 2);
check("fingerprint day cap is 3", SOCIAL_FP_DAY_LIMIT === 3);
check("fingerprint hour cap is 2", SOCIAL_FP_HOUR_LIMIT === 2);
check("guild wave hour cap is 10", SOCIAL_GUILD_WAVE_HOUR_LIMIT === 10);
check("guild wave day cap is 50", SOCIAL_GUILD_WAVE_DAY_LIMIT === 50);

// --- Wallet path untouched. ---
check("wallet seal still 50", meetsThreshold(0.5, 50));
check("wallet 49 still fails 50", !meetsThreshold(0.49, 50));
check("social max (0.40) never meets the wallet bar", !meetsThreshold(0.4, 50));

// --- DB integration (opt-in only: RUN_SOCIAL_DB_TESTS=1). ---
if (process.env.RUN_SOCIAL_DB_TESTS === "1") {
  const { getOrCreateSocialPass, getSocialPassByDiscordUser } = await import("../lib/social");
  const { getDb } = await import("../lib/db");
  const testUser = "999999999999999998";
  const sealedResult = scoreSocial({ accountCreatedAt: daysAgo(400), guildJoinedAt: daysAgo(100), roleCount: 2 });
  const lowResult = scoreSocial({ accountCreatedAt: daysAgo(400), guildJoinedAt: daysAgo(100), roleCount: 0 });
  const partialHigh = { ...sealedResult, complete: false };
  const partialLow = { ...lowResult, complete: false };
  const created = await getOrCreateSocialPass({ providerUserId: testUser, result: sealedResult });
  check("db: social pass created sealed at 28", created.sealed && created.score === 0.28);
  check("db: complete read stamps last_complete_at", !!created.lastCompleteAt);
  const lowered = await getOrCreateSocialPass({ providerUserId: testUser, result: lowResult });
  check("db: complete live read CAN lower the score (re-verification works)", lowered.score === 0.24 && !lowered.sealed);
  const kept = await getOrCreateSocialPass({ providerUserId: testUser, result: partialHigh });
  check("db: partial read inside the 7-day grace never lowers the stored score", kept.score === 0.28 && kept.sealed);
  const db = getDb();
  if (db) {
    // Age the last complete read past the grace period, then a
    // partial LOW read must replace the stored score (seal suspended
    // until a complete read lands).
    await db.query("UPDATE v2_social_passes SET last_complete_at = now() - interval '10 days' WHERE provider_user_id_hash = $1", [discordDbHash("user", testUser)]);
    const afterGrace = await getOrCreateSocialPass({ providerUserId: testUser, result: partialLow });
    check("db: partial read after the grace period CAN lower the score", afterGrace.score === 0.24 && !afterGrace.sealed);
  }
  const fetched = await getSocialPassByDiscordUser(testUser);
  check("db: social pass readable by discord user", fetched?.id === created.id);
  if (db) {
    await db.query("DELETE FROM v2_social_passes WHERE provider_user_id_hash = $1", [discordDbHash("user", testUser)]);
    console.log("ok - db: test rows cleaned up");
  }
} else {
  console.log("skip - db integration (set RUN_SOCIAL_DB_TESTS=1 to run it)");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
