# Discord/social id hashing migration — decision, exposure map, runbook

Audit 2026-12-26 §2.2 / §2.6 item 6: `v2_discord_*` tables stored
Discord guild/user/role ids in plaintext and `v2_social_passes`
stored `provider_user_id` in plaintext — a database leak exposes
the wallet ↔ Discord ↔ handle graph.

Status: **deployed and migrated — cutover completed 2026-12-28 ~00:01.**
The production cutover ran the runbook below (hash-only → verify →
encrypt → final verify PASSED: all 15 ID columns ok, 0 plaintext,
0 without hash, 0 duplicates, 0 bad hash, 0 bad format). The runbook
is kept as the record of the procedure; the remaining step is the
live dual-read confirmation in the real guild (Discord `/verify`,
social `/verify`, Stripe claim, `/unlink`).

## Decision

**Pure hashing (delete the raw ids) is NOT safe.** The raw ids must
stay recoverable, for three independent reasons found in the code:

1. **Discord REST only accepts real ids.** `grantRole` /
   `removeRole` (`PUT/DELETE /guilds/{guild}/members/{user}/roles/{role}`),
   `getGuildMemberProfile` (`GET /guilds/{guild}/members/{user}`) and
   `getGuildAdminStatus` all send the raw guild/user/role id to
   Discord. `deleteLink` returns guild + role ids from the database
   so `/unlink` can strip the roles, and `getSessionDiscordUserId`
   returns the raw user id from the link row so the Stripe
   guild-check / claim flow can ask Discord whether that user is a
   guild admin. A hash cannot be sent to Discord.
2. **The social score decodes account age from the raw snowflake.**
   `discordAccountCreatedAt` shifts the user id (`id >> 22`) to get
   the account creation time — impossible from a hash.
3. **The Stripe claim binds an order to a guild** and re-validates
   it with `isBotInGuild(guildId)` — again a raw guild id from the
   database.

**Hash-for-lookup + encrypt-at-rest IS safe, and is what was
implemented.** Every lookup and uniqueness check runs against a
`*_hash` column (full SHA-256, `discordDbHash`, scope
`spiral-db:discord:*` — unlinkable from the truncated
`discord:*` log hashes), and the id columns hold AES-256-GCM
ciphertext from `encryptField` (the same in-place pattern as
`v2_stripe_orders.customer_email` since P2-5; legacy plaintext
rows keep working because `decryptField` passes non-`enc:v1:`
values through). All lib function signatures are unchanged — every
caller still receives raw (decrypted) ids, so no route changed
except the two Stripe routes' inline SQL.

## Exposure map

| Table.column | Plaintext before | Lookups (all now by hash) | Raw id needed back? |
|---|---|---|---|
| `v2_discord_guilds.guild_id` | yes | `getGuildConfig`, `setGuildConfig` (hot: every `/verify`, `/check`, `/setup`, `/stats`) | yes — returned by `deleteLink` for role stripping |
| `v2_discord_guilds.role_id`, `basic_role_id` | yes | never looked up by value; read back by `getGuildConfig` | yes — `grantRole`/`removeRole` send it to Discord |
| `v2_discord_links.discord_user_id` | yes | `getLinkByDiscordUser`, `getLinkByPass`, `createLink` (hot: `/verify`, link flow, `/check`) | yes — `getSessionDiscordUserId` → admin checks |
| `v2_identity_discord_links.discord_user_id` | yes | `getIdentityLinkByDiscordUser/ByIdentity` (link flow, `/check`) | yes — same as above (Basic Verified path) |
| `v2_social_discord_links.discord_user_id` | yes | `getSocialLinkByDiscordUser/ByPass` (hot: social `/verify`) | yes — cross-method clash checks compare it |
| `v2_discord_link_codes.discord_user_id`, `.guild_id` | yes | by `code_hash` only; ids read back by `peek/consumeLinkCode` (hot: link flow) | yes — `computeSocialScore` + `grantRole` use them |
| `v2_discord_grants.guild_id`, `.discord_user_id` | yes | `recordGrant`, `removeGrant`, `guildStats`, `deleteLink`, free-cap counts (hot: `/verify`, `/stats`) | no — raw ids come from the interaction + guild config |
| `v2_free_grant_reservations.guild_id`, `.discord_user_id` | yes | `reserveFreeGrantSlot` counts (hot: `/verify`, free cap) | no — counts only |
| `v2_guild_plans.guild_id` | yes | `getGuildPlan`, `setGuildPlan`, `listGuildPlans` (hot: every grant decision; admin listing) | yes — admin UI + `set-guild-plan.ts` show the guild id |
| `v2_social_passes.provider_user_id` | yes | `getOrCreateSocialPass`, `getSocialPassByDiscordUser` (hot: social `/verify`) | yes — returned in `SocialPassRow` (interface unchanged) |
| `v2_stripe_orders.guild_id` | yes | `tryClaimOrder`, webhook binding + subscription-deleted handler, claim route (checkout/claim flow) | yes — `isBotInGuild` + claim guild-match checks |

Joins on the raw id: `readCommunityVerified`
(`lib/verification.ts`) joins `v2_discord_links` to
`v2_social_discord_links` on the user id — now joins on the hash
columns (same id ⇒ same hash on both sides). Verified by
`scripts/test-hash-migration.ts` (`communityVerified via hash join`).

Deliberately OUT of scope (documented, no user id, no wallet linkage):
- `v2_shield_decisions.guild_id` — plaintext by design (per-guild
  audit review; the applicant is already only a hash). See the
  comment on the table in `lib/db.ts`.
- `v2_social_guild_velocity.guild_id` — aggregate wave counter
  (guild + day + hour), no person in the row.

Also out of scope for this migration: `v2_users.address`
(wallet address in plaintext) — a separate audit item, not a
Discord id.

## How the code migration works

- `lib/crypto.ts`: `discordDbHash(scope, id)` (full 64-hex SHA-256
  of `spiral-db:discord:<scope>:<id>`) and `decryptId(value)`
  (decrypt-or-null, fail-closed).
- `lib/db.ts`: additive `*_hash` columns + unique indexes
  (`IF NOT EXISTS`). Old PKs stay on the id columns — they now
  constrain ciphertext (random per row, so useless for dedup);
  1:1 dedup is enforced by the hash unique indexes, and every
  `ON CONFLICT` targets them. No constraint surgery, no
  maintenance window.
- Readers match `hash = $1 OR (plain = $1 AND hash IS NULL)` so
  rows written between the pre-deploy backfill and the deploy
  still resolve. Writers "adopt" such legacy rows (UPDATE them to
  hash + ciphertext) instead of inserting a duplicate.
- `createLink` / `createIdentityLink` / `createSocialLink` keep
  throwing pg code `23505` on a Sybil clash (via `ON CONFLICT DO
  NOTHING` + a rowCount check), so the link route's clash handling
  is unchanged.

## Production runbook

Prerequisites: the code below is deployed OR the steps are run in
exactly this order. `SESSION_SECRET` (or
`SPIRALID_ENCRYPTION_KEY`) must be set wherever the script runs —
it is the field-encryption key; losing it strands the ciphertext
(the same key the nonces and `secret_encrypted` already depend on).

1. **Dry run** (read-only, safe anytime):
   `bun scripts/migrate-hash-discord-ids.ts --dry-run`
2. **Hash-only** (safe while old code runs — it only adds hashes):
   `bun scripts/migrate-hash-discord-ids.ts --hash-only --yes`
   Re-run `--verify` to confirm every row hashed.
3. **Deploy the new code.** (Deploy rule: push to main with
   Stelares authorship, or `scripts/deploy-vercel.py production`.)
4. **Hash-only again** (catches rows the old code wrote between
   step 2 and the deploy):
   `bun scripts/migrate-hash-discord-ids.ts --hash-only --yes`
5. **Encrypt in place** (only rows that already have a hash, so
   lookups keep working throughout):
   `bun scripts/migrate-hash-discord-ids.ts --encrypt --yes`
6. **Verify** (fails loudly on any bad hash, duplicate, bad
   snowflake format, or remaining plaintext):
   `bun scripts/migrate-hash-discord-ids.ts --verify`
   Also confirm in the app: `/verify` in Discord, a social
   `/verify`, a Stripe claim, and `/unlink` still work — the
   migration test proves the same flows locally
   (`scripts/test-hash-migration.ts`, 85 checks).

Rollback:
- Before step 5: redeploy the old code; the hash columns are
  ignored by it. No data change to undo.
- After step 5: `bun scripts/migrate-hash-discord-ids.ts
  --decrypt-plaintext --yes` restores plaintext ids from
  ciphertext (hashes stay — old code ignores them), then redeploy
  the old code. A database backup taken before step 2 is still
  the ultimate rollback.

Known edge: a user who links in the minutes between step 2 and
step 4 leaves a legacy plaintext row; the new code resolves it
via the legacy fallback and adopts it on the next write, and
step 4 hashes it. If a duplicate somehow exists, `--hash-only`
skips it with a `!!` line and `--verify` fails — clean the
duplicate row manually (keep the newer one) and re-run.

## Files changed (local only)

- `lib/crypto.ts` — `discordDbHash`, `decryptId`.
- `lib/db.ts` — hash columns + unique indexes (additive DDL).
- `lib/discord.ts` — all guild/link/code/grant queries by hash,
  ids encrypted in place, raw ids decrypted on read.
- `lib/social.ts` — social-pass upsert/lookups by hash.
- `lib/plans.ts` — guild plans + free-cap counts/reservations by hash.
- `lib/stripe.ts` — `tryClaimOrder` guard on the guild hash.
- `lib/verification.ts` — `readCommunityVerified` joins on hashes.
- `app/api/stripe/webhook/route.ts`, `app/api/stripe/claim/route.ts`
  — inline order reads decrypt the bound guild id.
- `scripts/migrate-hash-discord-ids.ts` — new: backfill script
  (`--dry-run` default, `--hash-only`, `--encrypt`, `--verify`,
  `--decrypt-plaintext`; refuses non-localhost writes without `--yes`).
- `scripts/test-hash-migration.ts` — new: 85 checks against a real
  throwaway local Postgres 16 (`spiral_hash_test`).
- `scripts/test-fake-db.ts`, `scripts/test-stripe.ts`,
  `scripts/test-social.ts`, `scripts/test-basic-verification.ts`,
  `scripts/set-guild-plan.ts` — test harness + scripts updated to
  the new SQL (fake keeps plaintext keys internally and translates
  hash/ciphertext params, so existing test scripts are unchanged).

Not touched: `lib/i18n/*`, `lib/admin.ts`, `app/admin/*`,
`lib/shield.ts`, `lib/abuse.ts`, SPIRXA, production data, Vercel.

## Verification (local, 2026-12-27)

- `bun run typecheck` — clean.
- `bun scripts/test-hash-migration.ts` — **85 passed, 0 failed**
  (throwaway Postgres 16 `spiral_hash_test`, localhost only).
- `bun scripts/test-discord.ts` — 99 passed.
- `bun scripts/test-shield-integration.ts` — 28 passed.
- `bun scripts/test-stripe-sandbox.ts` — 77 passed.
- `bun scripts/test-stripe.ts` — 71 passed.
- `bun scripts/test-social.ts` (incl. `RUN_SOCIAL_DB_TESTS=1`) — 82 passed.
- `bun scripts/test-p1p2-fixes.ts` — 55 passed.
- `bun scripts/test-discord-basic-wiring.ts` — 21 passed, 15 skipped (no DB).
- `bun scripts/test-basic-verification.ts` — 21 passed, **1 failed
  (pre-existing, unrelated)**: B6 copy check fails because
  `components/VerifyFlow.tsx` contains zero occurrences of
  "Basic Verified" — a file this migration never touched.
- `bun run build` — passed (Next.js build, route table emitted).
