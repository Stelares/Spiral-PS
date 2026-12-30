import { randomBytes } from "node:crypto";
import { discordConfig } from "./discord-light";
export { discordConfig, verifyDiscordSignature, DISCORD_APPLICATION_ID, DEFAULT_MIN_SCORE } from "./discord-light";
export type { DiscordConfig } from "./discord-light";
import { ensureSchema, getDb } from "./db";
import { getPass, getPassForAddress, SITE_URL } from "./pass";
import { decryptField, decryptId, discordDbHash, discordIdHash, encryptField, sha256Scoped } from "./crypto";
import { scoreToPct } from "./score";
import { scoreBandFromPoints, type WebhookEventType } from "./webhooks";
import { emitWebhookEventDb, type WebhookQueueDbLike } from "./webhooks-queue-db";
import { normalizeAddress } from "./address";
import { maskSensitiveInText } from "./mask";
import type { SocialScore } from "./social";

/**
 * Spiral ID Discord bot — proof of humanity for communities.
 *
 * Architecture: Discord HTTP interactions only (no gateway process).
 * Discord POSTs slash commands to /api/discord/interactions, signed
 * with Ed25519; we verify the signature, then use the Discord REST
 * API to grant/remove the Verified Human role. State lives in
 * additive v2_discord_* tables.
 *
 * Anti-Sybil rules:
 *  - One Spiral Pass links to exactly one Discord account, and one
 *    Discord account to exactly one pass (unique constraints).
 *  - Link codes are single-use, expire in 15 minutes, and are stored
 *    only as SHA-256 hashes.
 *  - The Verified Human role is granted only to members who hold the
 *    full Verified Human seal — linked wallet + score >= 50 + fresh
 *    human check (30 days) + wallet active 90+ days, as decided by
 *    lib/verification.ts — and whose score also meets the guild's
 *    minimum score (default 50, higher on paid plans). Score alone
 *    never grants the role. Linking alone never grants it.
 *
 * Secrets come from env only: DISCORD_PUBLIC_KEY (interaction
 * signature), DISCORD_BOT_TOKEN (REST role calls), DISCORD_CLIENT_ID
 * (install link + command registration). Without them the bot is
 * honestly "not configured" and the site keeps working.
 */

export const DISCORD_API = "https://discord.com/api/v10";
/** Manage Roles — the only permission the bot asks for. Never Administrator. */
export const DISCORD_PERMISSIONS = 1 << 28; // 268435456
export const LINK_CODE_TTL_MS = 15 * 60_000;

/**
 * Basic Verified role (2026-12-18) — the wallet-free level:
 * authenticated account + fresh human check. A guild admin picks a
 * DISTINCT role for it in /setup (`basic_role`); it is NEVER the
 * Verified Human role (`role_id`), and Community Verified stays
 * its own path (social seal, 28/40). Opt-in per guild: null means
 * the guild does not grant a basic role at all. The grant decision
 * lives in decideBasicGrant() below — the interactions route must
 * call it; this file only maps the role and decides.
 */
export const BASIC_VERIFIED_ROLE_NAME = "Basic Verified";




export function discordConfigured(): boolean {
  const config = discordConfig();
  return Boolean(config.publicKey && config.botToken && config.clientId);
}

/** Install URL, or null when the client id is not configured yet. */
export function discordInstallUrl(): string | null {
  const { clientId } = discordConfig();
  if (!clientId || !/^\d{5,25}$/.test(clientId)) return null;
  const params = new URLSearchParams({
    client_id: clientId,
    permissions: String(DISCORD_PERMISSIONS),
    scope: "bot applications.commands",
  });
  return `https://discord.com/oauth2/authorize?${params}`;
}


/* ---------------- link codes ---------------- */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** 12-char single-use link code (~70 bits), shown once to the member. */
export function newLinkCode(): string {
  const bytes = randomBytes(12);
  let code = "";
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

export function hashLinkCode(code: string): string {
  return sha256Scoped("spiral-discord-link", code);
}

export function meetsThreshold(score: number, minScore: number): boolean {
  return scoreToPct(score) >= minScore;
}

/* ---------------- guild config & links (DB) ---------------- */

/**
 * Audit 2026-12-26 (§2.2, §2.6 item 6) — Discord ids at rest.
 *
 * Id columns in the v2_discord_* tables hold the AES-256-GCM
 * ciphertext from encryptField (the same in-place pattern as
 * v2_stripe_orders.customer_email since P2-5); legacy plaintext
 * rows keep working because decryptField passes non-"enc:v1:"
 * values through. Every lookup and uniqueness check runs against
 * the *_hash column (discordDbHash — full SHA-256, unlinkable from
 * the truncated log hashes). Raw ids MUST stay recoverable: the
 * Discord REST API only accepts real guild/user/role ids
 * (grantRole, getGuildMemberProfile, getGuildAdminStatus), and the
 * social score decodes the account age from the raw snowflake —
 * so this is hash-for-lookup + encrypted-at-rest, never hash-only.
 * Readers below match `hash = $1 OR (plain = $1 AND hash IS NULL)`
 * so rows written between the pre-deploy backfill and the deploy
 * still resolve; writers "adopt" such legacy rows (UPDATE them to
 * hash + ciphertext) instead of inserting a duplicate. Backfill +
 * runbook: scripts/migrate-hash-discord-ids.ts.
 */

/** A 23505-shaped error, for writers that use ON CONFLICT DO NOTHING
 *  and must still report a Sybil clash to the route (which checks
 *  error.code === "23505"). */
function sybilClash(): Error & { code?: string } {
  const error = new Error(
    "duplicate key value violates unique constraint",
  ) as Error & { code?: string };
  error.code = "23505";
  return error;
}

export interface GuildConfig {
  guildId: string;
  roleId: string;
  minScore: number;
  /** No-wallet (social) verification enabled by an admin, or not. */
  allowSocial: boolean;
  /** Distinct role for Basic Verified (authenticated account +
   *  fresh human check). Null = the guild does not grant a basic
   *  role. Never equal to roleId — decideBasicGrant() enforces it. */
  basicRoleId: string | null;
}

/** Additive column for the basic role (IF NOT EXISTS, best-effort):
 *  a database without the column still works — the basic role
 *  simply reads as null (no basic grants) until the column lands. */
async function ensureBasicRoleColumn(): Promise<void> {
  const db = getDb();
  if (!db) return;
  await ensureSchema(db).catch(() => null);
  await db
    .query("ALTER TABLE v2_discord_guilds ADD COLUMN IF NOT EXISTS basic_role_id TEXT")
    .catch(() => null);
}

export interface DiscordLink {
  discordUserId: string;
  passId: string;
  createdAt: string;
}

export async function getGuildConfig(guildId: string): Promise<GuildConfig | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  await ensureBasicRoleColumn();
  const hash = discordDbHash("guild", guildId);
  type FullRow = { guild_id: string; role_id: string; min_score: number; allow_social: boolean; basic_role_id: string | null };
  type LegacyRow = { guild_id: string; role_id: string; min_score: number; allow_social: boolean };
  const full = await db.query<FullRow>(
    "SELECT guild_id, role_id, min_score, allow_social, basic_role_id FROM v2_discord_guilds WHERE guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)",
    [hash, guildId],
  ).catch(() => null);
  const rows: (FullRow | LegacyRow)[] = full?.rows ?? (await db.query<LegacyRow>(
    "SELECT guild_id, role_id, min_score, allow_social FROM v2_discord_guilds WHERE guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)",
    [hash, guildId],
  ).catch(() => ({ rows: [] as LegacyRow[] }))).rows;
  if (!rows[0]) return null;
  // The role id is what grantRole/removeRole send to Discord, so it
  // must decrypt — an undecryptable row is unusable (fail-closed).
  const roleId = decryptId(rows[0].role_id);
  if (!roleId) return null;
  return {
    guildId,
    roleId,
    minScore: rows[0].min_score,
    allowSocial: Boolean(rows[0].allow_social),
    basicRoleId: "basic_role_id" in rows[0] && rows[0].basic_role_id
      ? decryptId(rows[0].basic_role_id)
      : null,
  };
}

export async function setGuildConfig(
  guildId: string,
  roleId: string,
  minScore: number,
  allowSocial?: boolean,
  basicRoleId?: string | null,
): Promise<GuildConfig> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  await ensureBasicRoleColumn();
  const hash = discordDbHash("guild", guildId);
  const guildCipher = encryptField(guildId);
  const roleCipher = encryptField(roleId);
  // Adopt a legacy (pre-migration, plaintext, hash NULL) row instead
  // of inserting a second one for the same guild.
  const adopted = await db.query(
    `UPDATE v2_discord_guilds
     SET guild_id = $1, guild_id_hash = $2, role_id = $3, min_score = $4, updated_at = now()
     WHERE guild_id = $5 AND guild_id_hash IS NULL`,
    [guildCipher, hash, roleCipher, minScore, guildId],
  ).catch(() => null);
  if ((adopted?.rowCount ?? 0) === 0) {
    if (allowSocial === undefined) {
      await db.query(
        `INSERT INTO v2_discord_guilds (guild_id, guild_id_hash, role_id, min_score)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (guild_id_hash) DO UPDATE
           SET guild_id = EXCLUDED.guild_id, role_id = EXCLUDED.role_id,
               min_score = EXCLUDED.min_score, updated_at = now()`,
        [guildCipher, hash, roleCipher, minScore],
      );
    } else {
      await db.query(
        `INSERT INTO v2_discord_guilds (guild_id, guild_id_hash, role_id, min_score, allow_social)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (guild_id_hash) DO UPDATE
           SET guild_id = EXCLUDED.guild_id, role_id = EXCLUDED.role_id,
               min_score = EXCLUDED.min_score,
               allow_social = EXCLUDED.allow_social, updated_at = now()`,
        [guildCipher, hash, roleCipher, minScore, allowSocial],
      );
    }
  } else if (allowSocial !== undefined) {
    await db.query(
      "UPDATE v2_discord_guilds SET allow_social = $2, updated_at = now() WHERE guild_id_hash = $1",
      [hash, allowSocial],
    );
  }
  if (basicRoleId !== undefined) {
    // The basic role must be a DIFFERENT role from the Verified
    // Human role — granting the seal's role for the basic level
    // would erase the distinction between the two levels.
    if (basicRoleId !== null && basicRoleId === roleId) {
      throw new Error("The Basic Verified role must differ from the Verified Human role");
    }
    await db.query(
      `UPDATE v2_discord_guilds SET basic_role_id = $2, updated_at = now() WHERE guild_id_hash = $1`,
      [hash, basicRoleId === null ? null : encryptField(basicRoleId)],
    ).catch(() => null);
  }
  const config = await getGuildConfig(guildId);
  if (!config) throw new Error("Could not save guild config");
  return config;
}

/* ---------------- Basic Verified grant decision (pure) ---------------- */

/** Minimal verification shape the basic grant decision needs — the
 *  caller passes the fresh VerificationState from
 *  lib/verification.ts; only these three fields are read. */
export interface BasicGrantState {
  basicVerified: boolean;
  verifiedHuman: boolean;
  revoked: boolean;
}

export interface BasicGrantDecision {
  allowed: boolean;
  /** The role to grant when allowed — ALWAYS the guild's distinct
   *  basic role, NEVER the Verified Human role (config.roleId). */
  roleId: string | null;
  reason: string;
}

/**
 * Pure: may this member receive the guild's Basic Verified role?
 * Allowed only when the identity currently holds Basic Verified
 * (authenticated account + fresh human check), nothing is revoked,
 * and the guild configured a DISTINCT basic role. A Verified Human
 * holder also holds the basic level, so they may receive the basic
 * role too — but the decision NEVER returns the Verified Human
 * role id: the wallet path is the only way to that role. A social
 * (Community Verified) identity holds no human check, so it is
 * never granted here — it keeps its own social path.
 */
export function decideBasicGrant(
  state: BasicGrantState,
  config: Pick<GuildConfig, "roleId" | "basicRoleId"> | null,
): BasicGrantDecision {
  if (!config) return { allowed: false, roleId: null, reason: "guild-not-configured" };
  if (state.revoked) return { allowed: false, roleId: null, reason: "verification-revoked" };
  if (!state.basicVerified) {
    return { allowed: false, roleId: null, reason: "basic-not-verified" };
  }
  if (!config.basicRoleId) {
    return { allowed: false, roleId: null, reason: "no-basic-role-configured" };
  }
  if (config.basicRoleId === config.roleId) {
    return { allowed: false, roleId: null, reason: "basic-role-must-differ-from-verified-human-role" };
  }
  return { allowed: true, roleId: config.basicRoleId, reason: "basic-verified" };
}

/* ---------------- Verified Human grant decision (pure) ---------------- */

/** Minimal verification shape the Verified Human grant decision
 *  needs — the caller passes the fresh VerificationState from
 *  lib/verification.ts (getVerificationStateForWalletAddress, the
 *  same helper the public API uses); only these two fields are read. */
export interface VerifiedHumanGrantState {
  verifiedHuman: boolean;
  revoked: boolean;
}

export type VerifiedHumanGrantReason =
  | "verified-human"
  | "guild-not-configured"
  | "verification-revoked"
  | "verified-human-not-earned"
  | "below-guild-min-score";

export interface VerifiedHumanGrantDecision {
  allowed: boolean;
  /** The role to grant when allowed — the guild's Verified Human
   *  role (config.roleId). */
  roleId: string | null;
  reason: VerifiedHumanGrantReason;
}

/**
 * Pure: may this member receive the guild's Verified Human role?
 *
 * The role follows the SAME bar as the seal (audit D4, 2026-12-26):
 * the member must currently hold Verified Human as decided by
 * lib/verification.ts — linked wallet + score >= 50 + fresh human
 * check + wallet active 90+ days (or grandfathered) — AND the
 * fresh score must also meet the guild's own minimum score
 * (default 50; paid plans may set a higher bar). Score alone never
 * grants: a 1-day-old wallet with 80 points, or a 90-day wallet
 * whose human check expired, gets no role. The guild minimum is a
 * floor-raiser on top of the seal bar, never a replacement for it.
 */
export function decideVerifiedHumanGrant(
  state: VerifiedHumanGrantState,
  config: Pick<GuildConfig, "roleId" | "minScore"> | null,
  scorePct: number,
): VerifiedHumanGrantDecision {
  if (!config) return { allowed: false, roleId: null, reason: "guild-not-configured" };
  if (state.revoked) return { allowed: false, roleId: null, reason: "verification-revoked" };
  if (!state.verifiedHuman) {
    return { allowed: false, roleId: null, reason: "verified-human-not-earned" };
  }
  if (scorePct < config.minScore) {
    return { allowed: false, roleId: null, reason: "below-guild-min-score" };
  }
  return { allowed: true, roleId: config.roleId, reason: "verified-human" };
}

/** Human-readable form of the `missing` legs from a
 *  VerificationState, for grant-refusal replies ("…also needs a
 *  fresh human check and a wallet active 90+ days"). Pure. */
export function verifiedHumanMissingSummary(missing: string[]): string {
  const labels: Record<string, string> = {
    wallet: "a linked wallet",
    score: "a score of 50 or more",
    "human-check": "a fresh human check",
    "wallet-age": "a wallet active 90+ days",
  };
  const parts = missing.map((leg) => labels[leg] ?? leg).filter(Boolean);
  if (parts.length === 0) return "the full Verified Human bar";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export interface GuildMemberProfile {
  /** When the member joined the guild. Null when unreadable. */
  joinedAt: Date | null;
  /** Extra roles, excluding @everyone (Discord omits it from `roles`). */
  roleCount: number;
  /** Roles that count for the social score: non-managed roles,
   *  excluding the guild's own Verified Human role. Discord's API
   *  has no "auto-assignable" flag — `managed` (integration/bot
   *  roles, never earned) is the only class that can be excluded
   *  provably; a reaction role handed to everyone looks identical
   *  to an earned role, which is why the role signal is capped at 4
   *  and admins are warned about it. */
  countedRoleCount: number;
  /** True only when the guild role list was actually read. When
   *  false, countedRoleCount is unreliable and callers must treat
   *  roles as unreadable (partial read), never as 0. */
  rolesVerified: boolean;
  /** Currently boosting this server (`premium_since` present). */
  boosting: boolean;
}

/**
 * Bot liveness probe for GET /api/discord/status (audit 2026-12-28
 * §9): GET /users/@me with the bot token, with latency. Returns
 * null when the bot is not configured or Discord does not answer.
 * The bot username is public (the bot's own identity) — the token
 * never leaves this function.
 */
export interface DiscordBotProfile {
  id: string;
  username: string;
  latencyMs: number;
}

export async function getDiscordBotProfile(): Promise<DiscordBotProfile | null> {
  const { botToken } = discordConfig();
  if (!botToken) return null;
  const started = Date.now();
  try {
    const res = await fetch(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bot ${botToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: unknown; username?: unknown };
    if (typeof body.id !== "string" || typeof body.username !== "string") return null;
    return { id: body.id, username: body.username, latencyMs: Date.now() - started };
  } catch {
    return null;
  }
}

/**
 * Guild member profile from the Discord REST API (bot token):
 * join date, role count and boosting, plus the guild role list so
 * counted roles can exclude managed roles and the Verified Human
 * role. Every field is Discord's own data — nothing here comes from
 * the user. Null when the bot cannot read the member at all; callers
 * score that as incomplete, never as a long membership or many roles.
 */
export async function getGuildMemberProfile(
  guildId: string,
  userId: string,
): Promise<GuildMemberProfile | null> {
  const { botToken } = discordConfig();
  if (!botToken) return null;
  try {
    const [memberRes, rolesRes, config] = await Promise.all([
      fetch(
        `${DISCORD_API}/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}`,
        { headers: { Authorization: `Bot ${botToken}` }, signal: AbortSignal.timeout(8000) },
      ),
      fetch(`${DISCORD_API}/guilds/${encodeURIComponent(guildId)}/roles`, {
        headers: { Authorization: `Bot ${botToken}` },
        signal: AbortSignal.timeout(8000),
      }),
      getGuildConfig(guildId).catch(() => null),
    ]);
    if (!memberRes.ok) return null;
    const member = (await memberRes.json()) as {
      joined_at?: string;
      roles?: string[];
      premium_since?: string | null;
    };
    const joinedAt = member.joined_at ? new Date(member.joined_at) : null;
    const roleIds = Array.isArray(member.roles) ? member.roles : [];
    let countedRoleCount = roleIds.length;
    let rolesVerified = false;
    if (rolesRes.ok) {
      const guildRoles = (await rolesRes.json()) as { id?: string; managed?: boolean }[];
      const managed = new Set(
        guildRoles.filter((r) => r.managed && typeof r.id === "string").map((r) => r.id as string),
      );
      const verifiedRoleId = config?.roleId;
      countedRoleCount = roleIds.filter((id) => !managed.has(id) && id !== verifiedRoleId).length;
      rolesVerified = true;
    }
    return {
      joinedAt: joinedAt && !Number.isNaN(joinedAt.getTime()) ? joinedAt : null,
      roleCount: roleIds.length,
      countedRoleCount,
      rolesVerified,
      boosting: Boolean(member.premium_since),
    };
  } catch {
    return null;
  }
}

/* ---------------- guild admin checks (pricing / checkout) ---------------- */

/** Administrator (0x8) or Manage Server (0x20) — the same rule as
 *  the /setup + /stats gate in the interactions route. Pure, so the
 *  bit math is unit-tested without Discord. */
export function hasAdminPermissions(permissions: string | null | undefined): boolean {
  try {
    const bits = BigInt(permissions ?? "0");
    return (bits & BigInt(0x8)) !== BigInt(0) || (bits & BigInt(0x20)) !== BigInt(0);
  } catch {
    return false;
  }
}

export type GuildAdminStatus =
  | { ok: true; isAdmin: boolean; guildName: string | null; isOwner: boolean }
  | {
      ok: false;
      reason: "not-configured" | "guild-not-found" | "not-a-member" | "discord-error";
    };

async function discordGet(
  path: string,
  fetchFn: typeof fetch,
): Promise<Response | null> {
  const { botToken } = discordConfig();
  if (!botToken) return null;
  try {
    return await fetchFn(`${DISCORD_API}${path}`, {
      headers: { Authorization: `Bot ${botToken}` },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return null;
  }
}

/**
 * Is this Discord user an admin of this guild? Server-side, bot
 * token only. There is no Discord OAuth in this codebase (no
 * DISCORD_CLIENT_SECRET, no `guilds` scope), so the user id comes
 * from the requester's linked Spiral Pass (getSessionDiscordUserId
 * below), never from a client-supplied value.
 *
 * Two Discord calls, both bot-token:
 * - GET /guilds/{id}: the guild exists AND the bot is a member of
 *   it (Discord answers 404 when the bot is not in the guild). Also
 *   yields the guild name and owner_id.
 * - GET /guilds/{id}/permissions/member/{user}: Discord's own
 *   computed guild permissions for the member (roles + @everyone).
 *   The plain Get Guild Member endpoint does NOT return a
 *   permissions field — only interaction objects do — so this
 *   endpoint (added to the API in Oct 2026) is the honest one.
 * The guild owner counts as admin even without the bits.
 * `fetchFn` is injectable so tests can stub Discord without a bot.
 */
export async function getGuildAdminStatus(
  guildId: string,
  discordUserId: string,
  fetchFn: typeof fetch = fetch,
): Promise<GuildAdminStatus> {
  const { botToken } = discordConfig();
  if (!botToken) return { ok: false, reason: "not-configured" };
  const guildRes = await discordGet(`/guilds/${encodeURIComponent(guildId)}`, fetchFn);
  if (!guildRes) return { ok: false, reason: "discord-error" };
  if (guildRes.status === 404) return { ok: false, reason: "guild-not-found" };
  if (!guildRes.ok) return { ok: false, reason: "discord-error" };
  const guild = (await guildRes.json().catch(() => null)) as {
    name?: string;
    owner_id?: string;
  } | null;
  const isOwner = guild?.owner_id === discordUserId;
  const permsRes = await discordGet(
    `/guilds/${encodeURIComponent(guildId)}/permissions/member/${encodeURIComponent(discordUserId)}`,
    fetchFn,
  );
  if (!permsRes) return { ok: false, reason: "discord-error" };
  if (permsRes.status === 404) return { ok: false, reason: "not-a-member" };
  if (!permsRes.ok) return { ok: false, reason: "discord-error" };
  const perms = (await permsRes.json().catch(() => null)) as {
    permissions?: string;
  } | null;
  return {
    ok: true,
    isAdmin: isOwner || hasAdminPermissions(perms?.permissions),
    guildName: guild?.name ?? null,
    isOwner,
  };
}

/**
 * Is the bot a member of this guild? Webhook re-validation: the
 * guild must still exist and still have the bot when the payment
 * lands. False when unconfigured, unreachable, or not a member —
 * the caller then leaves the order unbound for the claim flow
 * instead of auto-assigning to a guild the bot cannot serve.
 */
export async function isBotInGuild(
  guildId: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const { botToken } = discordConfig();
  if (!botToken) return false;
  const res = await discordGet(`/guilds/${encodeURIComponent(guildId)}`, fetchFn);
  return res?.ok ?? false;
}

/**
 * The requester's Discord user id, from their Spiral ID session:
 * session wallet -> Spiral Pass -> linked Discord account (the
 * /discord/link 1:1 link). Identity sessions resolve through their
 * linked wallet, or through their own Discord link when they have
 * no wallet (Google/passkey). Null when signed out, unlinked, or outside a
 * request scope — getSession() reads next/headers cookies and
 * throws there (sandbox invocations included) — so this never
 * throws. Session and identity modules are imported dynamically so
 * this file's import-time cost (and the interactions cold path)
 * stays unchanged.
 */
export async function getSessionDiscordUserId(): Promise<string | null> {
  try {
    const { getSession } = await import("./session");
    const session = await getSession();
    if (!session) return null;
    let address: string | null = session.address ?? null;
    if (!address && session.identityId) {
      const { getLinkedWalletAddress } = await import("./auth-identity");
      address = await getLinkedWalletAddress(session.identityId).catch(() => null);
    }
    if (address) {
      const pass = await getPassForAddress(address).catch(() => null);
      const link = pass ? await getLinkByPass(pass.id) : null;
      if (link) return link.discordUserId;
    }
    if (!session.identityId) return null;
    return (await getIdentityLinkByIdentity(session.identityId))?.discordUserId ?? null;
  } catch {
    return null;
  }
}

export async function getLinkByDiscordUser(discordUserId: string): Promise<DiscordLink | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ discord_user_id: string; pass_id: string; created_at: Date }>(
    "SELECT discord_user_id, pass_id, created_at FROM v2_discord_links WHERE discord_user_id_hash = $1 OR (discord_user_id = $2 AND discord_user_id_hash IS NULL)",
    [discordDbHash("user", discordUserId), discordUserId],
  );
  if (!rows[0]) return null;
  const userId = decryptId(rows[0].discord_user_id);
  if (!userId) return null;
  return {
    discordUserId: userId,
    passId: rows[0].pass_id,
    createdAt: new Date(rows[0].created_at).toISOString(),
  };
}

export async function getLinkByPass(passId: string): Promise<DiscordLink | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ discord_user_id: string; pass_id: string; created_at: Date }>(
    "SELECT discord_user_id, pass_id, created_at FROM v2_discord_links WHERE pass_id = $1",
    [passId],
  );
  if (!rows[0]) return null;
  const userId = decryptId(rows[0].discord_user_id);
  if (!userId) return null;
  return {
    discordUserId: userId,
    passId: rows[0].pass_id,
    createdAt: new Date(rows[0].created_at).toISOString(),
  };
}

/** Creates a fresh link code for a member; older unused codes die. */
export async function createLinkCode(
  discordUserId: string,
  guildId: string,
): Promise<string> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  await db.query(
    "DELETE FROM v2_discord_link_codes WHERE (discord_user_id_hash = $1 OR (discord_user_id = $2 AND discord_user_id_hash IS NULL)) AND used_at IS NULL",
    [discordDbHash("user", discordUserId), discordUserId],
  );
  const code = newLinkCode();
  await db.query(
    `INSERT INTO v2_discord_link_codes (code_hash, discord_user_id, discord_user_id_hash, guild_id, guild_id_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      hashLinkCode(code),
      encryptField(discordUserId),
      discordDbHash("user", discordUserId),
      encryptField(guildId),
      discordDbHash("guild", guildId),
      new Date(Date.now() + LINK_CODE_TTL_MS),
    ],
  );
  return code;
}

export type ConsumeResult =
  | { ok: true; discordUserId: string; guildId: string }
  | { ok: false; reason: "invalid" | "expired" | "used" };

/** Reads a link code WITHOUT consuming it, so a caller can check
 *  preconditions (e.g. whether the guild allows social verification)
 *  before burning the single-use code. */
export async function peekLinkCode(
  code: string,
): Promise<ConsumeResult> {
  const db = getDb();
  if (!db) return { ok: false, reason: "invalid" };
  await ensureSchema(db);
  const { rows } = await db.query<{
    discord_user_id: string;
    guild_id: string;
    expires_at: Date;
    used_at: Date | null;
  }>(
    "SELECT discord_user_id, guild_id, expires_at, used_at FROM v2_discord_link_codes WHERE code_hash = $1",
    [hashLinkCode(code)],
  );
  if (!rows[0]) return { ok: false, reason: "invalid" };
  if (rows[0].used_at) return { ok: false, reason: "used" };
  if (new Date(rows[0].expires_at).getTime() <= Date.now()) return { ok: false, reason: "expired" };
  const discordUserId = decryptId(rows[0].discord_user_id);
  const guildId = decryptId(rows[0].guild_id);
  if (!discordUserId || !guildId) return { ok: false, reason: "invalid" };
  return { ok: true, discordUserId, guildId };
}

/** Atomically consumes a link code (single use). */
export async function consumeLinkCode(code: string): Promise<ConsumeResult> {
  const db = getDb();
  if (!db) return { ok: false, reason: "invalid" };
  await ensureSchema(db);
  const { rows } = await db.query<{
    discord_user_id: string;
    guild_id: string;
    expires_at: Date;
    used_at: Date | null;
  }>(
    `UPDATE v2_discord_link_codes SET used_at = now()
     WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
     RETURNING discord_user_id, guild_id, expires_at, used_at`,
    [hashLinkCode(code)],
  );
  if (rows[0]) {
    const discordUserId = decryptId(rows[0].discord_user_id);
    const guildId = decryptId(rows[0].guild_id);
    if (!discordUserId || !guildId) return { ok: false, reason: "invalid" };
    return { ok: true, discordUserId, guildId };
  }
  const { rows: existing } = await db.query<{ expires_at: Date; used_at: Date | null }>(
    "SELECT expires_at, used_at FROM v2_discord_link_codes WHERE code_hash = $1",
    [hashLinkCode(code)],
  );
  if (!existing[0]) return { ok: false, reason: "invalid" };
  if (existing[0].used_at) return { ok: false, reason: "used" };
  return { ok: false, reason: "expired" };
}

/** Records the 1:1 link. Throws with pg code 23505 on a Sybil clash. */
export async function createLink(discordUserId: string, passId: string): Promise<void> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  const hash = discordDbHash("user", discordUserId);
  // Adopt a legacy (pre-migration, plaintext, hash NULL) row for
  // this same user + pass instead of inserting a duplicate.
  const adopted = await db.query(
    `UPDATE v2_discord_links
     SET discord_user_id = $2, discord_user_id_hash = $3
     WHERE discord_user_id = $1 AND discord_user_id_hash IS NULL AND pass_id = $4`,
    [discordUserId, encryptField(discordUserId), hash, passId],
  ).catch(() => null);
  if ((adopted?.rowCount ?? 0) > 0) return;
  const inserted = await db.query(
    `INSERT INTO v2_discord_links (discord_user_id, discord_user_id_hash, pass_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (discord_user_id_hash) DO NOTHING`,
    [encryptField(discordUserId), hash, passId],
  );
  if ((inserted.rowCount ?? 0) === 0) throw sybilClash();
}

/* ---------------- identity links (wallet-free Basic Verified) ---------------- */

export interface IdentityDiscordLink {
  discordUserId: string;
  identityId: string;
  createdAt: string;
}

/** Wallet-free identity linked to a Discord account, if any. */
export async function getIdentityLinkByDiscordUser(
  discordUserId: string,
): Promise<IdentityDiscordLink | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ discord_user_id: string; identity_id: string; created_at: Date }>(
    "SELECT discord_user_id, identity_id, created_at FROM v2_identity_discord_links WHERE discord_user_id_hash = $1 OR (discord_user_id = $2 AND discord_user_id_hash IS NULL)",
    [discordDbHash("user", discordUserId), discordUserId],
  );
  if (!rows[0]) return null;
  const userId = decryptId(rows[0].discord_user_id);
  if (!userId) return null;
  return {
    discordUserId: userId,
    identityId: rows[0].identity_id,
    createdAt: new Date(rows[0].created_at).toISOString(),
  };
}

export async function getIdentityLinkByIdentity(
  identityId: string,
): Promise<IdentityDiscordLink | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ discord_user_id: string; identity_id: string; created_at: Date }>(
    "SELECT discord_user_id, identity_id, created_at FROM v2_identity_discord_links WHERE identity_id = $1",
    [identityId],
  );
  if (!rows[0]) return null;
  const userId = decryptId(rows[0].discord_user_id);
  if (!userId) return null;
  return {
    discordUserId: userId,
    identityId: rows[0].identity_id,
    createdAt: new Date(rows[0].created_at).toISOString(),
  };
}

/** Records the 1:1 identity link. Throws with pg code 23505 on a clash. */
export async function createIdentityLink(discordUserId: string, identityId: string): Promise<void> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  const hash = discordDbHash("user", discordUserId);
  const adopted = await db.query(
    `UPDATE v2_identity_discord_links
     SET discord_user_id = $2, discord_user_id_hash = $3
     WHERE discord_user_id = $1 AND discord_user_id_hash IS NULL AND identity_id = $4`,
    [discordUserId, encryptField(discordUserId), hash, identityId],
  ).catch(() => null);
  if ((adopted?.rowCount ?? 0) > 0) return;
  const inserted = await db.query(
    `INSERT INTO v2_identity_discord_links (discord_user_id, discord_user_id_hash, identity_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (discord_user_id_hash) DO NOTHING`,
    [encryptField(discordUserId), hash, identityId],
  );
  if ((inserted.rowCount ?? 0) === 0) throw sybilClash();
}

/* ---------------- social links (no-wallet passes) ---------------- */

export interface SocialDiscordLink {
  discordUserId: string;
  socialPassId: string;
  createdAt: string;
}

export async function getSocialLinkByDiscordUser(
  discordUserId: string,
): Promise<SocialDiscordLink | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ discord_user_id: string; social_pass_id: string; created_at: Date }>(
    "SELECT discord_user_id, social_pass_id, created_at FROM v2_social_discord_links WHERE discord_user_id_hash = $1 OR (discord_user_id = $2 AND discord_user_id_hash IS NULL)",
    [discordDbHash("user", discordUserId), discordUserId],
  );
  if (!rows[0]) return null;
  const userId = decryptId(rows[0].discord_user_id);
  if (!userId) return null;
  return {
    discordUserId: userId,
    socialPassId: rows[0].social_pass_id,
    createdAt: new Date(rows[0].created_at).toISOString(),
  };
}

export async function getSocialLinkByPass(
  socialPassId: string,
): Promise<SocialDiscordLink | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ discord_user_id: string; social_pass_id: string; created_at: Date }>(
    "SELECT discord_user_id, social_pass_id, created_at FROM v2_social_discord_links WHERE social_pass_id = $1",
    [socialPassId],
  );
  if (!rows[0]) return null;
  const userId = decryptId(rows[0].discord_user_id);
  if (!userId) return null;
  return {
    discordUserId: userId,
    socialPassId: rows[0].social_pass_id,
    createdAt: new Date(rows[0].created_at).toISOString(),
  };
}

/** Records the 1:1 social link. Throws with pg code 23505 on a clash. */
export async function createSocialLink(
  discordUserId: string,
  socialPassId: string,
): Promise<void> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  const hash = discordDbHash("user", discordUserId);
  const adopted = await db.query(
    `UPDATE v2_social_discord_links
     SET discord_user_id = $2, discord_user_id_hash = $3
     WHERE discord_user_id = $1 AND discord_user_id_hash IS NULL AND social_pass_id = $4`,
    [discordUserId, encryptField(discordUserId), hash, socialPassId],
  ).catch(() => null);
  if ((adopted?.rowCount ?? 0) > 0) return;
  const inserted = await db.query(
    `INSERT INTO v2_social_discord_links (discord_user_id, discord_user_id_hash, social_pass_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (discord_user_id_hash) DO NOTHING`,
    [encryptField(discordUserId), hash, socialPassId],
  );
  if ((inserted.rowCount ?? 0) === 0) throw sybilClash();
}

const GRANT_WHERE = `(guild_id_hash = $1 AND discord_user_id_hash = $2)
          OR (guild_id = $3 AND discord_user_id = $4
              AND guild_id_hash IS NULL AND discord_user_id_hash IS NULL)`;

function parseRoleIds(stored: string | null | undefined): string[] {
  if (!stored) return [];
  try {
    const ids = JSON.parse(decryptField(stored)) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Adds a role to the ones this member got here. /setup can change a
 *  server's role later, so unlinking needs the role actually granted. */
async function rememberGrantedRole(guildId: string, discordUserId: string, roleId: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  const key = [discordDbHash("guild", guildId), discordDbHash("user", discordUserId), guildId, discordUserId];
  const { rows } = await db.query<{ role_ids: string | null }>(
    `SELECT role_ids FROM v2_discord_grants WHERE ${GRANT_WHERE}`,
    key,
  );
  const known = parseRoleIds(rows[0]?.role_ids);
  if (known.includes(roleId)) return;
  await db.query(`UPDATE v2_discord_grants SET role_ids = $5 WHERE ${GRANT_WHERE}`, [
    ...key,
    encryptField(JSON.stringify([...known, roleId])),
  ]);
}

/** What to tell a member whose account was unlinked mid-verification. */
export const UNLINKED_DURING_VERIFY =
  "This Discord account was unlinked while it was being verified, so no role was kept. Run /verify in Discord to link again.";

async function isStillLinked(discordUserId: string, passId: string): Promise<boolean> {
  if (passId.startsWith("identity:")) {
    return (await getIdentityLinkByDiscordUser(discordUserId))?.identityId === passId.slice("identity:".length);
  }
  if ((await getLinkByDiscordUser(discordUserId))?.passId === passId) return true;
  return (await getSocialLinkByDiscordUser(discordUserId))?.socialPassId === passId;
}

/**
 * Grants a role and records it. The role call and the database are
 * separate, so an unlink can run in between; the link is read again at
 * the end and the role is taken back when it is gone. A bookkeeping
 * failure is logged and does not undo a role the member already has.
 */
export async function grantMemberRole(
  guildId: string,
  discordUserId: string,
  roleId: string,
  passId: string,
): Promise<{ ok: boolean; unlinked: boolean }> {
  const granted = await grantRole(guildId, discordUserId, roleId);
  if (!granted.ok) return { ok: false, unlinked: false };
  try {
    await recordGrant(guildId, discordUserId, passId);
    await rememberGrantedRole(guildId, discordUserId, roleId);
  } catch (error) {
    console.error("[discord] recordGrant failed after role granted", discordIdHash("guild", guildId), discordIdHash("user", discordUserId), maskSensitiveInText((error as Error)?.message ?? String(error)));
  }
  if (await isStillLinked(discordUserId, passId).catch(() => true)) return { ok: true, unlinked: false };
  await revokeMemberRoles(guildId, discordUserId, [roleId]);
  return { ok: false, unlinked: true };
}

export async function recordGrant(
  guildId: string,
  discordUserId: string,
  passId: string,
): Promise<void> {
  const db = getDb();
  if (!db) return;
  await ensureSchema(db);
  const guildHash = discordDbHash("guild", guildId);
  const userHash = discordDbHash("user", discordUserId);
  // Adopt a legacy (pre-migration, plaintext, hash NULL) grant row
  // for this same guild + member instead of inserting a duplicate.
  const adopted = await db.query(
    `UPDATE v2_discord_grants
     SET guild_id = $3, guild_id_hash = $4, discord_user_id = $5, discord_user_id_hash = $6,
         pass_id = $7, granted_at = now()
     WHERE guild_id = $1 AND discord_user_id = $2
       AND guild_id_hash IS NULL AND discord_user_id_hash IS NULL`,
    [guildId, discordUserId, encryptField(guildId), guildHash, encryptField(discordUserId), userHash, passId],
  ).catch(() => null);
  if ((adopted?.rowCount ?? 0) === 0) {
    await db.query(
      `INSERT INTO v2_discord_grants (guild_id, guild_id_hash, discord_user_id, discord_user_id_hash, pass_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id_hash, discord_user_id_hash)
       DO UPDATE SET guild_id = EXCLUDED.guild_id, discord_user_id = EXCLUDED.discord_user_id,
                     pass_id = EXCLUDED.pass_id, granted_at = now()`,
      [encryptField(guildId), guildHash, encryptField(discordUserId), userHash, passId],
    );
  }
  // Phase 5 — webhook emission (fail-open logging only; never blocks
  // the grant). The role grant mirrors the seal being granted.
  // Phase 6: the db handle is threaded through so the event is also
  // enqueued in the persistent queue when delivery is enabled
  // (disabled by default — with no endpoints configured this is
  // exactly the old fail-open log call).
  void emitDiscordGrantWebhook(passId, "verification.granted", db).catch(() => undefined);
}

/**
 * Phase 5 — fail-open webhook emission for Discord grant changes.
 * Looks up the pass (public only — a private pass emits nothing)
 * and its stored score band, then emits via lib/webhooks.ts. Any
 * failure is swallowed: webhooks never break the grant flow.
 * Phase 6: the db handle is threaded through so the event is also
 * enqueued in the persistent queue when delivery is enabled
 * (disabled by default).
 */
async function emitDiscordGrantWebhook(
  passId: string,
  type: WebhookEventType,
  db: WebhookQueueDbLike | null,
): Promise<void> {
  const pass = await getPass(passId).catch(() => null);
  if (!pass || !pass.isPublic) return;
  const stored = await getStoredPassScore(passId).catch(() => null);
  await emitWebhookEventDb(db, {
    type,
    passId,
    handle: pass.handle,
    seal: type === "verification.granted" ? "verified-human" : "none",
    scoreBand: stored ? scoreBandFromPoints(scoreToPct(stored.score)) : null,
    isPublic: true,
  });
}

/**
 * Takes away the Spiral ID roles a member has in one server: the ones
 * recorded with the grant, the server's current ones, and `extra`. The
 * grant row goes only when Discord confirms every removal (404 means
 * the role, member or server no longer exists), so a failed removal
 * can be retried. Returns whether everything was removed.
 */
export async function revokeMemberRoles(
  guildId: string,
  discordUserId: string,
  extra: string[] = [],
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db);
  const key = [discordDbHash("guild", guildId), discordDbHash("user", discordUserId), guildId, discordUserId];
  const { rows } = await db.query<{ role_ids: string | null }>(
    `SELECT role_ids FROM v2_discord_grants WHERE ${GRANT_WHERE}`,
    key,
  );
  const config = await getGuildConfig(guildId).catch(() => null);
  const roleIds = new Set([...parseRoleIds(rows[0]?.role_ids), ...extra]);
  if (config) roleIds.add(config.roleId);
  if (config?.basicRoleId) roleIds.add(config.basicRoleId);
  if (roleIds.size === 0) return false;
  const results = await Promise.all([...roleIds].map((roleId) => removeRole(guildId, discordUserId, roleId)));
  if (!results.every((result) => result.ok || result.status === 404)) return false;
  await db.query(`DELETE FROM v2_discord_grants WHERE ${GRANT_WHERE}`, key);
  return true;
}

/** Removes a member's roles in one server because the seal is gone,
 *  and tells webhook receivers. The link stays, so the member can
 *  re-verify later. */
export async function revokeSeal(guildId: string, discordUserId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db);
  const { rows } = await db.query<{ pass_id: string }>(
    `SELECT pass_id FROM v2_discord_grants WHERE ${GRANT_WHERE}`,
    [discordDbHash("guild", guildId), discordDbHash("user", discordUserId), guildId, discordUserId],
  );
  const removed = await revokeMemberRoles(guildId, discordUserId);
  if (removed && rows[0]) {
    void emitDiscordGrantWebhook(rows[0].pass_id, "verification.revoked", db).catch(() => undefined);
  }
  return removed;
}

/** Stored pass score (0-1) without a live RPC refresh — interactions
 *  must answer Discord within 3 seconds. Members refresh their score
 *  on spiralid.com, then run /verify again. */
export async function getStoredPassScore(
  passId: string,
): Promise<{ score: number; isVerified: boolean } | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ score: number; is_verified: boolean }>(
    `SELECT u.score, u.is_verified
     FROM v2_passes p JOIN v2_users u ON u.address = p.address
     WHERE p.id = $1 LIMIT 1`,
    [passId],
  );
  if (!rows[0]) return null;
  return { score: Number(rows[0].score) || 0, isVerified: Boolean(rows[0].is_verified) };
}

/** P1-7: a stored score older than this is "stale" — /verify must
 *  recompute it live before granting the role, instead of trusting
 *  a number that may predate a wallet sale/emptying. The seal
 *  threshold itself is unchanged (still 50 by default). */
export const SCORE_FRESHNESS_DAYS = 7;

/** Pure: is a score last updated at `scoreUpdatedAt` stale now? A
 *  missing timestamp is stale — an undated score is never trusted. */
export function isScoreStale(scoreUpdatedAt: Date | string | null | undefined, nowMs = Date.now()): boolean {
  if (!scoreUpdatedAt) return true;
  const updatedMs = new Date(scoreUpdatedAt).getTime();
  if (Number.isNaN(updatedMs)) return true;
  return nowMs - updatedMs >= SCORE_FRESHNESS_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * P1-7 — fresh pass score for /verify. Returns the stored score when
 * it is fresh (< 7 days); otherwise recomputes live via humanityScore
 * (60 s cache, in-flight dedup) and persists the result with the
 * same rule as the dashboard: a partial read never lowers the stored
 * score, a complete read (or a higher score) replaces it. When the
 * live read fails entirely (all RPCs down) the stored score is
 * returned with `fresh: false` so a Discord outage does not lock
 * members out — the staleness is visible to the caller.
 */
export async function getFreshPassScore(
  passId: string,
): Promise<{ score: number; isVerified: boolean; fresh: boolean; scoreUpdatedAt: string | null } | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{
    score: number;
    is_verified: boolean;
    address: string;
    score_updated_at: Date | null;
  }>(
    `SELECT u.score, u.is_verified, u.address, u.updated_at AS score_updated_at
     FROM v2_passes p JOIN v2_users u ON u.address = p.address
     WHERE p.id = $1 LIMIT 1`,
    [passId],
  );
  if (!rows[0]) return null;
  const stored = {
    score: Number(rows[0].score) || 0,
    isVerified: Boolean(rows[0].is_verified),
  };
  const scoreUpdatedAt = rows[0].score_updated_at
    ? new Date(rows[0].score_updated_at).toISOString()
    : null;
  if (!isScoreStale(rows[0].score_updated_at)) {
    return { ...stored, fresh: true, scoreUpdatedAt };
  }
  const { humanityScore } = await import("./score");
  const { recordTrustShadow, startWalletAgeLookup } = await import("./trust-shadow");
  // The age lookup runs in parallel with the score read, so the
  // shadow observation below hides inside the read latency instead
  // of adding to it. The Discord route defers slow commands, and
  // the shadow budget (2 s) bounds the extra wait.
  const agePromise = startWalletAgeLookup(rows[0].address);
  const live = await humanityScore(rows[0].address).catch(() => null);
  if (!live || live.checkedNetworks === 0) {
    return { ...stored, fresh: false, scoreUpdatedAt };
  }
  // Trust Engine V2 SHADOW (observes, decides nothing): record the
  // V1/V2 comparison for this live Discord re-read. Never throws,
  // never changes the score, seal or grant — a shadow failure only
  // means no row. The fresh-score path above (no live read) records
  // nothing: there is no new observation to compare. The
  // experimental signals are opted in with the pre-read timestamp
  // (rows[0].score_updated_at, the last score-read time) for the
  // revalidation flag.
  await recordTrustShadow(db, live, {
    agePromise,
    ageBudgetMs: 2_000,
    source: "discord",
    experimental: true,
    scoreUpdatedAt: rows[0].score_updated_at,
    // Phase 7 history (shadow only): see /api/auth/verify —
    // without a configured Alchemy key nothing is fetched.
    historyAddress: rows[0].address,
  });
  if (live.complete || live.score > stored.score) {
    const updated = await db
      .query<{ updated_at: Date }>(
        "UPDATE v2_users SET score = $2, is_verified = $3, updated_at = now() WHERE address = $1 RETURNING updated_at",
        [normalizeAddress(rows[0].address), live.score, live.isVerified],
      )
      .catch(() => null);
    return {
      score: live.score,
      isVerified: live.isVerified,
      fresh: true,
      scoreUpdatedAt: updated?.rows[0]
        ? new Date(updated.rows[0].updated_at).toISOString()
        : new Date().toISOString(),
    };
  }
  return { ...stored, fresh: false, scoreUpdatedAt };
}

/**
 * Trust Engine V2 SHADOW — social observations (2026-12-21).
 * Records one aggregate-only V2-vs-V1 row for a live Discord
 * social (no-wallet) verification. The wallet-free path is the
 * primary growth path, and until now its traffic was invisible to
 * the shadow — the "walletless-state" V2 decision kind could never
 * be calibrated. The row carries no Discord id, no pass id, no IP:
 * only the numeric comparison and generic labels (see
 * lib/trust-shadow.ts). Never throws and never changes the grant:
 * a shadow failure only means no row, and V1 below stays the only
 * decision. Called by the /verify social flow after the live
 * social score is computed, sealed or not — calibration needs the
 * full distribution, not just the seals.
 */
export async function recordSocialTrustShadow(live: SocialScore): Promise<void> {
  try {
    const { recordTrustShadowSocial } = await import("./trust-shadow");
    const db = getDb();
    await recordTrustShadowSocial(db, live, { source: "discord" });
  } catch (error) {
    // Shadow must never fail /verify: log and let V1 decide alone.
    console.warn(
      "[trust-shadow] recordSocialTrustShadow failed (non-fatal, V1 decides alone)",
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Spiral Shield — SHADOW MODE wiring for /verify (Front 3,
 * 2026-12-19). Evaluates evaluateShield for one linked-wallet
 * /verify attempt with REAL counters, persists the audit row, and
 * logs one structured line — and changes NOTHING about the grant:
 * V1 (full Verified Human bar + guild minimum score + free cap,
 * decided by the caller) stays the only decision. The result is
 * observed, never applied.
 *
 * Why shadow, not enforcement: there is no admin review surface
 * yet (a `review` has nowhere to land — no queue, no approve
 * button), and Shield's thresholds have never been calibrated on
 * real /verify traffic. Shadow accumulates the audit rows first;
 * turning a `review`/`deny` into a held or blocked grant is a
 * product decision for Dev after calibration.
 *
 * Counters (all real, no invented values):
 *  - grantsThisMonth / alreadyGrantedThisMonth — lib/plans.ts
 *    (monthlyVerifiedCount / alreadyGrantedThisMonth, same source
 *    the free-cap check uses).
 *  - monthlyGrantLimit — the guild's plan (Free: 100, paid: null).
 *  - minLegacyScore — the guild's own /setup bar (config.minScore),
 *    so Shield mirrors the V1 bar instead of imposing a second one.
 *  - attemptsLastHour / guildAttemptsLastHour / guildAttemptsLastDay
 *    — counted from the audit log itself (shieldAttemptCounts):
 *    evaluations of this guarded action in the last hour/day.
 *  - valueTier "low": a /verify role grant is community access
 *    (<~US$ 10). There is no per-action tier config yet — a guild
 *    running a high-value giveaway cannot raise the tier through
 *    /verify today (follow-up: per-action tier on the guarded
 *    route, not on the role grant).
 *
 * Applicant mapping from getFreshPassScore: the seal is the V1
 * Verified Human state, the score is the fresh 0–100 value, and
 * evidenceComplete / verificationFresh come from the read itself —
 * an RPC-outage fallback (fresh:false) is incomplete/stale
 * evidence, so Shield reviews it instead of allowing on a number
 * nobody could re-read. A missing timestamp is stale (isScoreStale
 * fails closed).
 *
 * Never throws and never returns a deny-by-default: any failure
 * (DB down, counters unreadable, audit insert failed) degrades to
 * "no row / zero counters" and the caller proceeds with V1 alone.
 * Returns null only when the evaluation itself could not run.
 */
export async function evaluateShieldForVerify(input: {
  guildId: string;
  userId: string;
  /** Fresh pass score, 0–1, as returned by getFreshPassScore. */
  score: number;
  isVerified: boolean;
  fresh: boolean;
  scoreUpdatedAt: string | null;
  /** The guild's own /setup bar (0–100). */
  minScore: number;
}): Promise<import("./shield").ShieldResult | null> {
  try {
    const { evaluateShield, recordShieldDecision, shieldAttemptCounts, shieldApplicantHash, DEFAULT_SHIELD_RULES } =
      await import("./shield");
    const plans = await import("./plans");
    const db = getDb();
    const applicantHash = shieldApplicantHash(input.guildId, input.userId);
    const [counts, grantsThisMonth, alreadyGranted, guildPlan] = await Promise.all([
      shieldAttemptCounts(db, input.guildId, applicantHash).catch(() => ({
        applicantHour: 0,
        guildHour: 0,
        guildDay: 0,
      })),
      plans.monthlyVerifiedCount(input.guildId).catch(() => 0),
      plans.alreadyGrantedThisMonth(input.guildId, input.userId).catch(() => false),
      plans.getGuildPlan(input.guildId).catch(() => ({ guildId: input.guildId, plan: "free" as const, endsAt: null })),
    ]);
    const result = evaluateShield(
      {
        legacyScore: scoreToPct(input.score ?? 0),
        seal: input.isVerified ? "verified-human" : "none",
        method: "wallet",
        evidenceComplete: input.fresh,
        verificationFresh: !isScoreStale(input.scoreUpdatedAt),
      },
      {
        valueTier: "low",
        guildId: input.guildId,
        grantsThisMonth,
        alreadyGrantedThisMonth: alreadyGranted,
        attemptsLastHour: counts.applicantHour,
        guildAttemptsLastHour: counts.guildHour,
        guildAttemptsLastDay: counts.guildDay,
      },
      {
        ...DEFAULT_SHIELD_RULES,
        minLegacyScore: input.minScore,
        monthlyGrantLimit: plans.PLANS[guildPlan.plan].monthlyLimit,
      },
    );
    // Audit: append-only row (best-effort) + one structured log
    // line for the log monitor. No Discord user id, no wallet, no
    // pass id in either — only the scoped applicant hash.
    if (db) {
      await recordShieldDecision(db, result.audit, applicantHash).catch(() => null);
    }
    console.info(
      JSON.stringify({
        event: "shield.decision",
        decision: result.decision,
        reason: result.reason,
        // P2-12 — same class as P2-3: the guild id is an identifier,
        // log only its scoped hash (the audit object returned to the
        // caller keeps the raw guildId; only the log line is hashed).
        guildIdHash: discordIdHash("guild", input.guildId),
        valueTier: result.audit.valueTier,
        method: result.audit.method,
        seal: result.audit.seal,
        legacyScore: result.audit.legacyScore,
        rulesVersion: result.audit.rulesVersion,
        applicantHash: applicantHash.slice(0, 16),
        shadow: true,
        decidedAt: result.audit.decidedAt,
      }),
    );
    return result;
  } catch (error) {
    // Shadow must never fail /verify: log and let V1 decide alone.
    console.warn(
      "[shield] evaluateShieldForVerify failed (non-fatal, V1 decides alone)",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/** Stored social pass score (points 0-40 as 0-0.40). `isVerified` is
 *  always false for social passes: they never earn the Verified
 *  Human seal. `sealed` is the Community Verified bar (28). */
export async function getStoredSocialPassScore(
  passId: string,
): Promise<{ score: number; isVerified: false; sealed: boolean } | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{ score: number; is_sealed: boolean }>(
    "SELECT score, is_sealed FROM v2_social_passes WHERE id = $1 LIMIT 1",
    [passId],
  );
  if (!rows[0]) return null;
  return {
    score: Number(rows[0].score) || 0,
    isVerified: false,
    sealed: Boolean(rows[0].is_sealed),
  };
}

export async function guildStats(guildId: string): Promise<{ granted: number }> {
  const db = getDb();
  if (!db) return { granted: 0 };
  await ensureSchema(db);
  const { rows } = await db.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM v2_discord_grants WHERE guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)",
    [discordDbHash("guild", guildId), guildId],
  );
  return { granted: Number(rows[0]?.count ?? 0) };
}

export interface UnlinkResult {
  /** A wallet, social or identity link existed. */
  hadLink: boolean;
  /** Servers where every Spiral ID role is confirmed gone. */
  serversCleared: number;
  /** Servers where Discord did not confirm the removal. Their grant
   *  rows stay, so running the unlink again retries them. */
  serversFailed: number;
}

/**
 * Unlinks a Discord account and removes its Spiral ID roles, seal and
 * basic, in every server that granted one. The links go first: a
 * verification running at the same time then sees that the link is gone
 * (grantMemberRole) or left a grant row that is read below.
 * `currentGuildId` is the server the member asked from; its roles are
 * removed even when the grant was never recorded.
 */
export async function unlinkDiscordUser(
  discordUserId: string,
  currentGuildId?: string,
): Promise<UnlinkResult> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  await ensureSchema(db);
  const key = [discordDbHash("user", discordUserId), discordUserId];
  const mine = "discord_user_id_hash = $1 OR (discord_user_id = $2 AND discord_user_id_hash IS NULL)";
  let links = 0;
  for (const table of ["v2_discord_links", "v2_social_discord_links", "v2_identity_discord_links"]) {
    links += (await db.query(`DELETE FROM ${table} WHERE ${mine}`, key)).rowCount ?? 0;
  }
  await db.query(`DELETE FROM v2_discord_link_codes WHERE ${mine}`, key);

  const { rows } = await db.query<{ guild_id: string }>(
    `SELECT guild_id FROM v2_discord_grants WHERE ${mine}`,
    key,
  );
  const guildIds = new Set(rows.map((row) => decryptId(row.guild_id)).filter((id): id is string => id !== null));
  if (links > 0 && currentGuildId && (await getGuildConfig(currentGuildId).catch(() => null))) {
    guildIds.add(currentGuildId);
  }
  const removed = await Promise.all(
    [...guildIds].map((guildId) => revokeMemberRoles(guildId, discordUserId).catch(() => false)),
  );
  const serversCleared = removed.filter(Boolean).length;
  return { hadLink: links > 0, serversCleared, serversFailed: removed.length - serversCleared };
}

/* ---------------- names shown before linking ---------------- */

/** The Discord account and server behind a link code, so the person
 *  confirming can see what they are about to connect. Null parts mean
 *  Discord did not answer. */
export async function describeDiscordAccount(
  discordUserId: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ username: string; displayName: string | null } | null> {
  const res = await discordGet(`/users/${encodeURIComponent(discordUserId)}`, fetchFn);
  const user = res?.ok
    ? ((await res.json().catch(() => null)) as { username?: unknown; global_name?: unknown } | null)
    : null;
  if (typeof user?.username !== "string") return null;
  return { username: user.username, displayName: typeof user.global_name === "string" ? user.global_name : null };
}

export async function getGuildName(guildId: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  const res = await discordGet(`/guilds/${encodeURIComponent(guildId)}`, fetchFn);
  const guild = res?.ok ? ((await res.json().catch(() => null)) as { name?: unknown } | null) : null;
  return typeof guild?.name === "string" ? guild.name : null;
}

/* ---------------- Discord REST (role grant/remove) ---------------- */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Seconds Discord asks us to wait, from the Retry-After header or
 *  the 429 JSON body (`retry_after`, seconds, may be fractional).
 *  Null when the response carries no usable value. */
async function discordRetryAfterSeconds(response: Response): Promise<number | null> {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  }
  try {
    const body = (await response.clone().json()) as { retry_after?: unknown };
    if (typeof body?.retry_after === "number" && Number.isFinite(body.retry_after)) {
      return Math.max(0, body.retry_after);
    }
  } catch {
    // Not JSON — no retry hint in the body.
  }
  return null;
}

/**
 * Discord REST with retries (Stage 6). A role grant/remove is the
 * user-visible step of /verify: a single 429 or 5xx used to fail the
 * whole verification and tell the member to try again, even though
 * Discord expects clients to back off and retry. Now 429s (honoring
 * Discord's Retry-After, capped at 10 s) and 5xx/network errors are
 * retried up to 3 attempts with a small backoff. 4xx other than 429
 * (unknown member/role, missing permissions, bad bot token) still
 * fail fast — retrying those never helps and would burn the
 * interaction window. No retry ever changes the request: same method
 * + path, so a retried PUT/DELETE is idempotent by construction.
 */
/** P2-12 — the REST path carries guild/user/role ids
 *  (/guilds/<id>/members/<id>/roles/<id>): mask each segment with
 *  its scoped hash before logging, keeping the path shape.
 *  OBS-NEW-2 (audit 2026-12-21) — defence in depth: also mask the
 *  generic segments /channels/, /applications/ and /users/, so a
 *  future log of a new REST path (e.g. command registration
 *  /applications/<clientId>/commands) never leaks a raw id.
 *  discordIdHash only scopes guild/user/role, so channels and
 *  applications use the same `discord:<scope>:` formula via
 *  sha256Scoped, keeping their hashes unlinkable from the others. */
export function maskDiscordRestPath(path: string): string {
  return path
    .replace(/\/guilds\/(\d{17,20})/g, (_m, id: string) => `/guilds/${discordIdHash("guild", id)}`)
    .replace(/\/members\/(\d{17,20})/g, (_m, id: string) => `/members/${discordIdHash("user", id)}`)
    .replace(/\/roles\/(\d{17,20})/g, (_m, id: string) => `/roles/${discordIdHash("role", id)}`)
    .replace(/\/channels\/(\d{17,20})/g, (_m, id: string) => `/channels/${sha256Scoped("discord:channel", id).slice(0, 16)}`)
    .replace(/\/applications\/(\d{17,20})/g, (_m, id: string) => `/applications/${sha256Scoped("discord:application", id).slice(0, 16)}`)
    .replace(/\/users\/(\d{17,20})/g, (_m, id: string) => `/users/${discordIdHash("user", id)}`);
}

async function discordRest(
  method: "PUT" | "DELETE",
  path: string,
): Promise<{ ok: boolean; status: number }> {
  const { botToken } = discordConfig();
  if (!botToken) return { ok: false, status: 0 };
  let lastStatus = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${DISCORD_API}${path}`, {
        method,
        headers: {
          Authorization: `Bot ${botToken}`,
          "X-Audit-Log-Reason": "Spiral ID proof of humanity",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) return { ok: true, status: response.status };
      lastStatus = response.status;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === 2) return { ok: false, status: response.status };
      const hinted = await discordRetryAfterSeconds(response);
      const waitMs =
        hinted !== null
          ? Math.min(10_000, Math.ceil(hinted * 1000))
          : Math.min(2000, 250 * 2 ** attempt);
      console.error(
        `[discord] REST ${response.status} on ${method} ${maskDiscordRestPath(path)} — retry ${attempt + 1}/3 in ${waitMs}ms`,
      );
      await sleep(waitMs);
    } catch {
      lastStatus = 0;
      if (attempt === 2) return { ok: false, status: 0 };
      await sleep(Math.min(2000, 250 * 2 ** attempt));
    }
  }
  return { ok: false, status: lastStatus };
}

export function grantRole(guildId: string, userId: string, roleId: string) {
  return discordRest("PUT", `/guilds/${guildId}/members/${userId}/roles/${roleId}`);
}

export function removeRole(guildId: string, userId: string, roleId: string) {
  return discordRest("DELETE", `/guilds/${guildId}/members/${userId}/roles/${roleId}`);
}

/* ---------------- slash commands ---------------- */

/** Manage Server (0x20) — who may run /setup and /stats. */
const MANAGE_GUILD = "32";

export const DISCORD_COMMANDS = [
  {
    name: "verify",
    description: "Prove you're human with Spiral ID and get the Verified Human role",
    dm_permission: false,
  },
  {
    name: "check",
    description: "Check your Spiral ID verification status in this server",
    dm_permission: false,
  },
  {
    name: "unlink",
    description: "Unlink your Spiral Pass from this Discord account",
    dm_permission: false,
  },
  {
    name: "setup",
    description: "Admin: set the Verified Human role and minimum score",
    dm_permission: false,
    default_member_permissions: MANAGE_GUILD,
    options: [
      {
        name: "role",
        description: "Role granted to verified humans",
        type: 8, // ROLE
        required: true,
      },
      {
        name: "min_score",
        description: "Minimum Spiral ID score, 0-100 (default 50)",
        type: 4, // INTEGER
        required: false,
        min_value: 0,
        max_value: 100,
      },
      {
        name: "social",
        description: "Allow verification without a wallet (Community Verified, max 40 points)",
        type: 5, // BOOLEAN
        required: false,
      },
      {
        name: "basic_role",
        description: "Role granted to Basic Verified members (account + human check, no wallet) — must differ from the Verified Human role",
        type: 8, // ROLE
        required: false,
      },
    ],
  },
  {
    name: "stats",
    description: "Admin: how many members verified with Spiral ID here",
    dm_permission: false,
    default_member_permissions: MANAGE_GUILD,
  },
] as const;

let commandsRegistered = false;

/**
 * Registers slash commands with Discord (idempotent PUT). Called
 * fire-and-forget when Discord pings the interactions endpoint, so
 * saving the endpoint URL in the Developer Portal is enough — no
 * separate script or token handling outside the server.
 */
export async function ensureCommandsRegistered(): Promise<void> {
  if (commandsRegistered) return;
  const { botToken, clientId } = discordConfig();
  if (!botToken || !clientId) return;
  commandsRegistered = true;
  try {
    const response = await fetch(`${DISCORD_API}/applications/${clientId}/commands`, {
      method: "PUT",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(DISCORD_COMMANDS),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      commandsRegistered = false;
      console.error("[discord] command registration failed", response.status);
    }
  } catch {
    commandsRegistered = false;
    console.error("[discord] command registration error");
  }
}

export function linkUrl(code: string): string {
  return `${SITE_URL}/discord/link?code=${encodeURIComponent(code)}`;
}
