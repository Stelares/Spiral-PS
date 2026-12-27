import { ensureSchema, getDb } from "./db";
import { decryptId, discordDbHash, encryptField } from "./crypto";
import { bytesToHex } from "./hex";

/**
 * Verification WITHOUT a wallet — the social path. Hardened design.
 *
 * Why this exists: most Discord members, especially gamers, have no
 * wallet. The wallet path stays the strong proof (on-chain history,
 * 0-100, Verified Human seal at 50). The social path is a weaker,
 * clearly labelled second proof for people who only have a Discord
 * account — it never earns the Verified Human seal, never reaches 50,
 * and never counts as `verifiedHuman` in the public API.
 *
 * SECURITY FIRST — what this path does NOT do:
 *  - It never touches the wallet path. Social passes live in
 *    `v2_social_passes`, never in `v2_users`/`v2_passes`; social users
 *    get no website session, no dashboard, no API keys, no ZK
 *    credential, no `/api/pass/recheck` — every one of those routes
 *    requires a wallet session (`session.address`), and a social user
 *    has none, so they 401. The wallet seal, threshold and scoring
 *    code are unchanged.
 *  - One Discord account holds exactly ONE identity, wallet or social:
 *    unique constraints on both link tables plus cross-method checks
 *    in the link route (a Discord account linked to a wallet pass
 *    cannot also take a social pass, and vice versa).
 *  - A guild must opt in (`/setup social:true`, default off) before a
 *    social pass can earn its role. Existing guilds stay wallet-only
 *    unless an admin turns it on.
 *  - Re-verification: a social verification is only good for 30 days.
 *    Every `/verify` re-run recomputes the score live; a complete
 *    live read REPLACES the stored score (it can go down — a bought
 *    account that lost its roles, or left and rejoined, loses the
 *    seal). A partial read (Discord API unreachable) is trusted to
 *    lower the score only after a 7-day grace without a complete
 *    read: a fresh complete read protects the stored score for 7
 *    days, so a transient outage cannot strip a seal overnight, but
 *    a bought account cannot hide behind partial reads forever.
 *    `/check` shows the last verification date.
 *
 * SCORED SIGNALS — only what the Discord bot token can actually read
 * server-side, in one member fetch + the snowflake. Every signal below
 * is read from Discord's own data, never from anything the user types.
 *  1. Discord account age — snowflake id. Cannot be backdated. Max
 *     12 (study 2026-12-17: an aged account costs US$ 0.69–11 on the
 *     open market, so age alone must never carry the seal).
 *  2. Guild membership age — `joined_at` from the bot REST API. Max
 *     12 — the only signal with a time cost specific to that server.
 *  3. Guild roles — COUNTED roles only: non-managed roles (Discord
 *     `managed` roles are integration/bot roles, never earned) and
 *     excluding the guild's own Verified Human role. Max 4. Honest
 *     limit: the Discord API has no "auto-assignable" flag, so a
 *     reaction role handed to everyone looks identical to an earned
 *     role — the cap is 4 and admins are warned that servers giving
 *     roles to everyone weaken this signal.
 *  4. Server boosting — `premium_since` on the member object. A real,
 *     recurring paid commitment. Small weight: money alone proves
 *     little, and it is purchasable.
 *  At most 40 points (0.40) as a cap — the reachable max with the
 *  current weights is 31. The "Community Verified" seal needs 28
 *  AND at least 3 contributing signal groups AND account age >= 180
 *  days AND guild membership >= 60 days. The floors matter: an aged
 *  account alone scores at most 12; a fresh account scores at most
 *  19 even with every other signal maxed — it can never seal. No
 *  single signal, and no pair of signals, can seal on its own.
 *  A typical real gamer (1-year account, 100 days in the server,
 *  2 counted roles) scores exactly 28 across 3 groups and seals.
 *
 * USE POLICY — what the social seal is (not) for. The study priced
 * a sealed social identity at ~US$ 1–11 + lead time, so the seal is
 * only economically sound for low-value use: channel access,
 * verified chat, small giveaways worth under ~US$ 10 per account.
 * NEVER for airdrops, votes with value, paid campaigns, or token
 * whitelists — those need the wallet proof (Verified Human, 50+).
 * This is documented in SOCIAL-VERIFY.md, not just in code.
 *
 * DISCARDED SIGNALS — considered, rejected, not scored (see
 * SOCIAL-VERIFY.md for the full list):
 *  - Avatar / display name: readable, but settable in seconds. 0 pts.
 *  - Nitro (`premium_type` on the user object): not reliably returned
 *    for other users to a bot token, so not used. Only `premium_since`
 *    (boosting, on the member object) is read.
 *  - Email/phone verified: only present when fetching the current
 *    user (`@me`), not for other users via bot token. Not used.
 *  - Message count / activity: the bot has no message-content intent
 *    and never reads messages, by design. Not used; roles are the
 *    activity proxy.
 *  - Linked accounts (X / Telegram / Steam / GitHub): Discord's
 *    `connections` are only visible through user OAuth, which is not
 *    configured. The signal exists in the breakdown as 0/unavailable
 *    until a real OAuth app lands (phase 2) — a typed @handle proves
 *    nothing and is never accepted.
 *
 * Identity model: a social pass lives in `v2_social_passes`, keyed by
 * (provider, provider_user_id). No website session in phase 1: the
 * single-use Discord link code is the authentication for the link
 * step, and the role in Discord is the product. A web session for
 * social users needs Discord OAuth (phase 2, see SOCIAL-VERIFY.md).
 */

export const SOCIAL_PROVIDER = "discord" as const;
export const SOCIAL_MAX_POINTS = 40;
export const SOCIAL_SEAL_POINTS = 28;
export const SOCIAL_SEAL_NAME = "Community Verified";
/** A social verification expires after 30 days without re-verifying. */
export const SOCIAL_REVERIFY_DAYS = 30;
/** After this many days without a complete live read, a partial read
 *  is trusted to lower the stored score (grace period, see
 *  getOrCreateSocialPass). */
export const SOCIAL_PARTIAL_GRACE_DAYS = 7;
/** Seal floors: account and guild age minimums, in days. */
export const SOCIAL_MIN_ACCOUNT_DAYS = 180;
export const SOCIAL_MIN_GUILD_DAYS = 60;
/** Seal needs points from at least this many independent groups. */
export const SOCIAL_MIN_GROUPS = 3;

/** Discord epoch: snowflake timestamps count ms since 2015-01-01. */
export const DISCORD_EPOCH_MS = 1_420_070_400_000;

export interface SocialProviderInfo {
  id: string;
  label: string;
  /** True only when a server-side verification for it exists today. */
  configured: boolean;
  /** Why it is (not) available — shown in docs, never a vague "soon". */
  note: string;
}

export const SOCIAL_PROVIDERS: SocialProviderInfo[] = [
  {
    id: "discord",
    label: "Discord",
    configured: true,
    note: "Account age from the snowflake id + guild join date, roles and boosting from the bot REST API. Proven by Discord-signed interactions and single-use link codes.",
  },
  {
    id: "x",
    label: "X",
    configured: false,
    note: "Not connected: needs a real X OAuth app and a server-side token exchange. A typed @handle proves nothing and is not accepted.",
  },
  {
    id: "telegram",
    label: "Telegram",
    configured: false,
    note: "Not connected: needs Telegram Login Widget verification (hash check against the bot token) on the server. Not built yet.",
  },
];

/** Discord account creation time, decoded from the snowflake id. */
export function discordAccountCreatedAt(discordUserId: string): Date | null {
  if (!/^\d{5,25}$/.test(discordUserId)) return null;
  try {
    const ms = Number(BigInt(discordUserId) >> BigInt(22)) + DISCORD_EPOCH_MS;
    if (!Number.isFinite(ms) || ms < DISCORD_EPOCH_MS || ms > Date.now() + 60_000) return null;
    return new Date(ms);
  } catch {
    return null;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Account-age points (max 12). Tiers, not a smooth curve: auditable,
 *  and a 29-day-old account scores the same 0 as a 1-day-old one.
 *  Capped at 12 — an aged account costs US$ 0.69–11 on the open
 *  market (study 2026-12-17), so it must never carry the seal. */
export function accountAgePoints(ageDays: number): number {
  if (ageDays < 30) return 0;
  if (ageDays < 90) return 3;
  if (ageDays < 180) return 6;
  if (ageDays < 365) return 9;
  return 12;
}

/** Guild-membership points (max 12). Joining yesterday proves nothing. */
export function guildAgePoints(ageDays: number): number {
  if (ageDays < 7) return 0;
  if (ageDays < 30) return 3;
  if (ageDays < 90) return 6;
  return 12;
}

/** Counted-role points (max 4). The input is the COUNTED role count:
 *  non-managed roles excluding the guild's Verified Human role (see
 *  getGuildMemberProfile) — the activity proxy, granted by humans or
 *  other bots for participation. Capped at 4 because the Discord API
 *  cannot tell an earned role from a reaction role handed to
 *  everyone, so this signal must never carry the seal on its own. */
export function guildRolePoints(roleCount: number): number {
  if (roleCount <= 0) return 0;
  if (roleCount < 2) return 2;
  return 4;
}

/** Server-boosting points (max 3). A recurring paid commitment; small
 *  weight, because money alone proves little and it is purchasable. */
export function boostingPoints(isBoosting: boolean): number {
  return isBoosting ? 3 : 0;
}

export interface SocialSignal {
  id: string;
  label: string;
  points: number;
  maxPoints: number;
  /** Human-readable value, e.g. "412 days". Null when unreadable. */
  value: string | null;
  /** True when the signal could not be read (never silently 0-as-data). */
  unavailable?: boolean;
}

export interface SocialScore {
  /** Points on the 0-40 social scale. */
  points: number;
  /** 0-1, on the same 0-100 scale as the wallet score (40 pts = 0.40). */
  score: number;
  sealed: boolean;
  /** Signal groups contributing points (>0). The seal needs >= 3. */
  groups: number;
  /** True only when every scored signal was actually read. A partial
   *  read never lowers a stored score (see getOrCreateSocialPass). */
  complete: boolean;
  /** Seal floors, for honest messaging about what is missing. */
  floors: { accountDays: number | null; guildDays: number | null };
  breakdown: SocialSignal[];
}

export interface SocialScoreInput {
  accountCreatedAt: Date | null;
  guildJoinedAt: Date | null;
  /** Extra guild roles, excluding @everyone. Null when unreadable. */
  roleCount?: number | null;
  /** Currently boosting this server (`premium_since` present). */
  isBoosting?: boolean;
  now?: Date;
}

export function scoreSocial(input: SocialScoreInput): SocialScore {
  const now = input.now ?? new Date();
  const accountDays =
    input.accountCreatedAt === null
      ? null
      : Math.max(0, Math.floor((now.getTime() - input.accountCreatedAt.getTime()) / DAY_MS));
  const guildDays =
    input.guildJoinedAt === null
      ? null
      : Math.max(0, Math.floor((now.getTime() - input.guildJoinedAt.getTime()) / DAY_MS));
  const accountPoints = accountDays === null ? 0 : accountAgePoints(accountDays);
  const guildPoints = guildDays === null ? 0 : guildAgePoints(guildDays);
  const roleCount = input.roleCount ?? null;
  const rolePoints = roleCount === null ? 0 : guildRolePoints(roleCount);
  const boostPoints = boostingPoints(input.isBoosting ?? false);
  const points = Math.min(
    SOCIAL_MAX_POINTS,
    accountPoints + guildPoints + rolePoints + boostPoints,
  );
  const groups = [accountPoints, guildPoints, rolePoints, boostPoints].filter((p) => p > 0).length;
  const floorsMet =
    (accountDays ?? 0) >= SOCIAL_MIN_ACCOUNT_DAYS &&
    (guildDays ?? 0) >= SOCIAL_MIN_GUILD_DAYS;
  const complete = accountDays !== null && guildDays !== null && roleCount !== null;
  return {
    points,
    score: points / 100,
    sealed: points >= SOCIAL_SEAL_POINTS && groups >= SOCIAL_MIN_GROUPS && floorsMet,
    groups,
    complete,
    floors: { accountDays, guildDays },
    breakdown: [
      {
        id: "discord-account-age",
        label: "Discord account age",
        points: accountPoints,
        maxPoints: 12,
        value: accountDays === null ? null : `${accountDays} days`,
        unavailable: accountDays === null,
      },
      {
        id: "guild-membership-age",
        label: "Member of this server for",
        points: guildPoints,
        maxPoints: 12,
        value: guildDays === null ? null : `${guildDays} days`,
        unavailable: guildDays === null,
      },
      {
        id: "guild-roles",
        label: "Roles in this server (activity)",
        points: rolePoints,
        maxPoints: 4,
        value: roleCount === null ? null : `${roleCount} roles`,
        unavailable: roleCount === null,
      },
      {
        id: "server-boost",
        label: "Boosting this server",
        points: boostPoints,
        maxPoints: 3,
        value: input.isBoosting ? "yes" : "no",
      },
      {
        id: "linked-accounts",
        label: "Other accounts linked (X / Telegram)",
        points: 0,
        maxPoints: 0,
        value: "not connected",
        unavailable: true,
      },
    ],
  };
}

/** Social bar for a guild: 28 points, fixed — not a custom wallet bar.
 *  Points alone are not the seal; see SocialScore.sealed (groups +
 *  floors). Use this only for the points half of the check. */
export function meetsSocialThreshold(points: number): boolean {
  return points >= SOCIAL_SEAL_POINTS;
}

/** True when a stored social verification is older than the
 *  re-verification window and must be recomputed live. */
export function isSocialStale(updatedAt: string | Date | null, now = new Date()): boolean {
  if (!updatedAt) return true;
  const updated = new Date(updatedAt).getTime();
  if (Number.isNaN(updated)) return true;
  return now.getTime() - updated > SOCIAL_REVERIFY_DAYS * DAY_MS;
}

/**
 * Scores a Discord user live: snowflake age + one bot REST member
 * fetch (join date, roles, boosting). Returns null when the account
 * id itself is unusable; a failed member fetch still scores account
 * age alone, marked incomplete (never silently treated as a full read).
 */
export async function computeSocialScore(
  guildId: string,
  discordUserId: string,
): Promise<SocialScore | null> {
  const accountCreatedAt = discordAccountCreatedAt(discordUserId);
  if (!accountCreatedAt) return null;
  const { getGuildMemberProfile } = await import("./discord");
  const member = await getGuildMemberProfile(guildId, discordUserId);
  // Roles are scored only when the guild role list was actually read
  // (counted roles = non-managed, excluding the Verified Human role).
  // If that read failed, roles are unreadable — a partial read, never
  // silently counted as 0 and never silently counted at face value.
  return scoreSocial({
    accountCreatedAt,
    guildJoinedAt: member?.joinedAt ?? null,
    roleCount: member && member.rolesVerified ? member.countedRoleCount : null,
    isBoosting: member?.boosting ?? false,
  });
}

/** True when a partial live read may replace the stored score: the
 *  last complete read is missing or older than the grace period.
 *  Inside the grace period a partial read is an outage, not evidence
 *  — it preserves the stored score. After it, a partial read that
 *  keeps failing is treated as a real loss (e.g. the member left the
 *  guild or lost its roles) and can lower the score / suspend the seal
 *  until a complete read lands. */
export function partialReadLowers(
  lastCompleteAt: string | Date | null,
  now = new Date(),
): boolean {
  if (!lastCompleteAt) return true;
  const last = new Date(lastCompleteAt).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last > SOCIAL_PARTIAL_GRACE_DAYS * DAY_MS;
}

/* ---------------- social passes (DB) ---------------- */

export interface SocialPassRow {
  id: string;
  provider: string;
  providerUserId: string;
  score: number;
  sealed: boolean;
  signals: SocialScore["breakdown"] | null;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
  /** Last complete live read, or null if none yet. Drives the
   *  partial-read grace period (partialReadLowers). */
  lastCompleteAt: string | null;
}

export function newSocialPassId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `spiral_social_${bytesToHex(bytes)}`;
}

function rowToSocialPass(row: {
  id: string;
  provider: string;
  provider_user_id: string;
  score: number;
  is_sealed: boolean;
  signals: SocialScore["breakdown"] | null;
  is_public: boolean;
  created_at: Date;
  updated_at: Date;
  last_complete_at: Date | null;
}): SocialPassRow | null {
  // provider_user_id is ciphertext at rest (decryptField passes
  // legacy plaintext through); an undecryptable row is unusable.
  const providerUserId = decryptId(row.provider_user_id);
  if (!providerUserId) return null;
  return {
    id: row.id,
    provider: row.provider,
    providerUserId,
    score: Number(row.score) || 0,
    sealed: Boolean(row.is_sealed),
    signals: row.signals,
    isPublic: Boolean(row.is_public),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    lastCompleteAt: row.last_complete_at ? new Date(row.last_complete_at).toISOString() : null,
  };
}

/**
 * Creates or refreshes the social pass for a Discord user.
 *  - A COMPLETE live read replaces the stored score (it can go down:
 *    roles lost, left and rejoined, account sold — re-verification
 *    must be able to take the seal away, or it is theatre) and
 *    stamps last_complete_at.
 *  - A PARTIAL read lowers the stored score only after the grace
 *    period (7 days without a complete read — see partialReadLowers).
 *    Inside the grace period it preserves the stored score: an
 *    unreadable member profile is an outage, not evidence the user
 *    got younger. A first-ever partial read (no stored pass) is
 *    stored as-is — there is nothing to preserve.
 */
export async function getOrCreateSocialPass(input: {
  providerUserId: string;
  result: SocialScore;
}): Promise<SocialPassRow> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  const existing = await getSocialPassByDiscordUser(input.providerUserId);
  const replace =
    input.result.complete ||
    !existing ||
    partialReadLowers(existing.lastCompleteAt);
  const userHash = discordDbHash("user", input.providerUserId);
  const userCipher = encryptField(input.providerUserId);
  // Adopt a legacy (pre-migration, plaintext, hash NULL) pass row
  // for this same user instead of inserting a second one.
  await db.query(
    `UPDATE v2_social_passes
     SET provider_user_id = $2, provider_user_id_hash = $3
     WHERE provider = $1 AND provider_user_id = $4 AND provider_user_id_hash IS NULL`,
    [SOCIAL_PROVIDER, userCipher, userHash, input.providerUserId],
  ).catch(() => null);
  const { rows } = await db.query<{
    id: string;
    provider: string;
    provider_user_id: string;
    score: number;
    is_sealed: boolean;
    signals: SocialScore["breakdown"] | null;
    is_public: boolean;
    created_at: Date;
    updated_at: Date;
    last_complete_at: Date | null;
  }>(
    replace
      ? `INSERT INTO v2_social_passes (id, provider, provider_user_id, provider_user_id_hash, score, is_sealed, signals, last_complete_at)
         VALUES ($1, $2, $3, $8, $4, $5, $6::jsonb, CASE WHEN $7 THEN now() ELSE NULL END)
         ON CONFLICT (provider, provider_user_id_hash) DO UPDATE
           SET provider_user_id = EXCLUDED.provider_user_id,
               score = EXCLUDED.score,
               is_sealed = EXCLUDED.is_sealed,
               signals = EXCLUDED.signals,
               last_complete_at = CASE WHEN $7 THEN now() ELSE v2_social_passes.last_complete_at END,
               updated_at = now()
         RETURNING id, provider, provider_user_id, score, is_sealed, signals, is_public, created_at, updated_at, last_complete_at`
      : `INSERT INTO v2_social_passes (id, provider, provider_user_id, provider_user_id_hash, score, is_sealed, signals, last_complete_at)
         VALUES ($1, $2, $3, $8, $4, $5, $6::jsonb, CASE WHEN $7 THEN now() ELSE NULL END)
         ON CONFLICT (provider, provider_user_id_hash) DO UPDATE
           SET provider_user_id = EXCLUDED.provider_user_id,
               score = GREATEST(v2_social_passes.score, EXCLUDED.score),
               is_sealed = v2_social_passes.is_sealed OR EXCLUDED.is_sealed,
               signals = CASE WHEN EXCLUDED.score >= v2_social_passes.score THEN EXCLUDED.signals ELSE v2_social_passes.signals END,
               updated_at = now()
         RETURNING id, provider, provider_user_id, score, is_sealed, signals, is_public, created_at, updated_at, last_complete_at`,
    [
      newSocialPassId(),
      SOCIAL_PROVIDER,
      userCipher,
      input.result.score,
      input.result.sealed,
      JSON.stringify(input.result.breakdown),
      input.result.complete,
      userHash,
    ],
  );
  if (!rows[0]) throw new Error("Could not create social pass");
  const pass = rowToSocialPass(rows[0]);
  if (!pass) throw new Error("Could not create social pass");
  return pass;
}

export async function getSocialPassById(id: string): Promise<SocialPassRow | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{
    id: string;
    provider: string;
    provider_user_id: string;
    score: number;
    is_sealed: boolean;
    signals: SocialScore["breakdown"] | null;
    is_public: boolean;
    created_at: Date;
    updated_at: Date;
    last_complete_at: Date | null;
  }>(
    `SELECT id, provider, provider_user_id, score, is_sealed, signals, is_public, created_at, updated_at, last_complete_at
     FROM v2_social_passes WHERE id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] ? rowToSocialPass(rows[0]) : null;
}

export async function getSocialPassByDiscordUser(
  discordUserId: string,
): Promise<SocialPassRow | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{
    id: string;
    provider: string;
    provider_user_id: string;
    score: number;
    is_sealed: boolean;
    signals: SocialScore["breakdown"] | null;
    is_public: boolean;
    created_at: Date;
    updated_at: Date;
    last_complete_at: Date | null;
  }>(
    `SELECT id, provider, provider_user_id, score, is_sealed, signals, is_public, created_at, updated_at, last_complete_at
     FROM v2_social_passes WHERE provider = $1 AND (provider_user_id_hash = $2 OR (provider_user_id = $3 AND provider_user_id_hash IS NULL)) LIMIT 1`,
    [SOCIAL_PROVIDER, discordDbHash("user", discordUserId), discordUserId],
  );
  return rows[0] ? rowToSocialPass(rows[0]) : null;
}
