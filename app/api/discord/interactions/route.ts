import { after, NextResponse } from "next/server";
import { discordIdHash } from "@/lib/crypto";
import { formatDateShort } from "@/lib/date";
import { discordConfig, verifyDiscordSignature, DEFAULT_MIN_SCORE } from "@/lib/discord-light";
import { scoreToPct } from "@/lib/score";
import { maskSensitiveInText } from "@/lib/mask";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Discord HTTP interactions endpoint (slash commands, no gateway).
 *
 * Every request must carry a valid Ed25519 signature from Discord
 * (x-signature-ed25519 / x-signature-timestamp over timestamp+body).
 * Unsigned or badly signed requests get 401 — Discord itself probes
 * this when the endpoint URL is saved in the Developer Portal.
 * Replies are ephemeral (flags 64): scores are the member's business.
 */

const EPHEMERAL = 64;

/**
 * Per-request arrival logs (post arrival, ping, interaction received,
 * direct reply) used to be console.info on every request, which the
 * Vercel runtime-errors view groups as "errors". Gated behind
 * SPIRALID_DISCORD_DEBUG=1 (default off); real failures still log
 * via console.error unconditionally.
 */
const DISCORD_DEBUG = process.env.SPIRALID_DISCORD_DEBUG === "1";
function discordDebug(...args: unknown[]): void {
  if (DISCORD_DEBUG) console.info(...args);
}

/** P2-3 — Discord guild/user ids are identifiers: log only a
 *  truncated SHA-256 hash, never the raw id. Shared helper lives in
 *  lib/crypto.ts (discordIdHash); the three call sites below use it. */

interface ReplyPayload { content: string; components?: unknown[] }
function reply(content: string, components?: unknown[]): ReplyPayload {
  return { content, ...(components ? { components } : {}) };
}

interface Interaction {
  id?: string;
  application_id?: string;
  token?: string;
  type: number;
  guild_id?: string;
  member?: { user?: { id: string }; permissions?: string };
  user?: { id: string };
  data?: {
    name?: string;
    options?: { name: string; value?: string | number }[];
  };
}

function isAdmin(interaction: Interaction): boolean {
  // Administrator (0x8) or Manage Server (0x20) in the member bitfield.
  try {
    const permissions = BigInt(interaction.member?.permissions ?? "0");
    return (permissions & BigInt(0x8)) !== BigInt(0) || (permissions & BigInt(0x20)) !== BigInt(0);
  } catch {
    return false;
  }
}

async function handleVerify(lib: typeof import("@/lib/discord"), guildId: string, userId: string) {
  const { getGuildConfig, getLinkByDiscordUser, getFreshPassScore, getSocialLinkByDiscordUser, getStoredSocialPassScore, meetsThreshold, decideVerifiedHumanGrant, verifiedHumanMissingSummary, grantRole, recordGrant, createLinkCode, linkUrl } = lib;
  const { meetsSocialThreshold, SOCIAL_SEAL_POINTS, SOCIAL_MAX_POINTS } = await import("@/lib/social");
  const plans = await import("@/lib/plans");
  const config = await getGuildConfig(guildId);
  if (!config) {
    return reply(
      "Spiral ID isn't set up in this server yet. An admin needs to run `/setup` and pick the Verified Human role first.",
    );
  }
  const link = await getLinkByDiscordUser(userId);
  if (link) {
    // P1-7: fresh score, not the stored one — a stale stored score
    // (wallet sold/emptied since the last check) must not grant.
    const pass = await getFreshPassScore(link.passId);
    // Spiral Shield (shadow): evaluate with real counters and
    // persist the audit row. The result is OBSERVED, never applied
    // — V1 below stays the only grant decision. Best-effort: the
    // helper never throws, so a Shield failure cannot fail /verify.
    await lib.evaluateShieldForVerify({
      guildId,
      userId,
      score: pass?.score ?? 0,
      isVerified: pass?.isVerified ?? false,
      fresh: pass?.fresh ?? false,
      scoreUpdatedAt: pass?.scoreUpdatedAt ?? null,
      minScore: config.minScore,
    });
    const scorePct = scoreToPct(pass?.score ?? 0);
    if (pass && meetsThreshold(pass.score, config.minScore)) {
      // D4 (audit 2026-12-26): the Verified Human role follows the
      // SAME bar as the seal — the fresh verification state from
      // lib/verification.ts (the same helper the public API uses),
      // not the score alone. A 1-day-old wallet with 80 points, or
      // a 90-day wallet whose human check expired, holds no seal
      // and gets no role. A state read that fails grants nothing
      // (fail-closed for the role).
      const { getWalletAddressForPass, getVerificationStateForWalletAddress } =
        await import("@/lib/verification");
      const walletAddress = await getWalletAddressForPass(link.passId).catch(() => null);
      const state = walletAddress
        ? await getVerificationStateForWalletAddress(walletAddress).catch(() => null)
        : null;
      const decision = decideVerifiedHumanGrant(
        { verifiedHuman: state?.verifiedHuman ?? false, revoked: state?.revoked ?? false },
        config,
        scorePct,
      );
      if (!decision.allowed) {
        if (decision.reason === "verification-revoked") {
          return reply(
            "Your Spiral ID verification was revoked (for example, the wallet was unlinked). Re-verify at spiralid.com/verify, then run `/verify` again.",
          );
        }
        return reply(
          `Your score is ${scorePct}/100, but the Verified Human seal also needs ${verifiedHumanMissingSummary(state?.missing ?? [])}. Re-verify at spiralid.com/verify, then run \`/verify\` again.`,
        );
      }
      const grant = await plans.checkGrantAllowed(guildId, userId);
      if (!grant.allowed) {
        return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
      }
      // P2-1: reserve the Free slot atomically before granting —
      // the check above and the grant below are not atomic on their own.
      if (!(await plans.reserveFreeGrantSlot(guildId, userId))) {
        return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
      }
      const granted = await grantRole(guildId, userId, config.roleId);
      if (!granted.ok) {
        return reply(
          `You're verified (score ${scorePct}/100), but I couldn't grant the role. An admin should check that my role sits **above** the Verified Human role, then run \`/verify\` again.`,
        );
      }
      // Stage 6: the role is already granted — a DB failure recording
      // it must not turn this into "Something broke" (the member
      // would re-run /verify and hit the cap/reservation confusion).
      // The grant row is bookkeeping for /stats and the monthly cap;
      // the reservation made above still counts the slot. Log loudly
      // so a missing row is visible, and keep the success reply.
      await recordGrant(guildId, userId, link.passId).catch((error: unknown) => {
        console.error("[discord] recordGrant failed after role granted", discordIdHash("guild", guildId), discordIdHash("user", userId), maskSensitiveInText((error as Error)?.message ?? String(error)));
      });
      return reply(
        `✅ Verified human — score ${scorePct}/100. The <@&${config.roleId}> role is yours. No documents, no biometrics.`,
      );
    }
    return reply(
      `Your Spiral Pass is linked, but your score is ${scorePct}/100 and this server asks for ${config.minScore}. Grow your on-chain activity, hit **Recheck Score** on spiralid.com, then run \`/verify\` again.`,
    );
  }
  // No wallet link: maybe a no-wallet (social) identity exists.
  // Re-verification: every /verify recomputes the score LIVE from
  // Discord (account age + member profile). A complete live read
  // replaces the stored score — it can go down. If the seal is gone,
  // the role and the grant go with it; the link stays, so the member
  // can re-verify later. A social verification is only good for 30
  // days (SOCIAL_REVERIFY_DAYS); /check shows the last check date.
  // A partial live read lowers the stored score only after a 7-day
  // grace without a complete read (see partialReadLowers) — inside
  // the grace it preserves the stored score.
  const socialLink = await getSocialLinkByDiscordUser(userId);
  if (socialLink) {
    const { computeSocialScore, getOrCreateSocialPass, SOCIAL_REVERIFY_DAYS } = await import("@/lib/social");
    const { removeGrant, removeRole } = lib;
    const stored = await getStoredSocialPassScore(socialLink.socialPassId);
    // A null live read means Discord's API was unreachable: keep the
    // stored score (a partial read lowers it only after the 7-day
    // grace — see getOrCreateSocialPass) and grant on it.
    // A complete live read replaces it — up or down.
    const live = await computeSocialScore(guildId, userId);
    // Trust Engine V2 SHADOW (social, 2026-12-21): record the
    // V1/V2 comparison for this live social read, sealed or not.
    // Aggregate-only, never throws, never changes the grant below.
    if (live) await lib.recordSocialTrustShadow(live);
    let points = scoreToPct(stored?.score ?? 0);
    let sealed = stored?.sealed ?? false;
    if (live) {
      const refreshed = await getOrCreateSocialPass({ providerUserId: userId, result: live });
      points = scoreToPct(refreshed.score);
      sealed = refreshed.sealed;
    }
    if (!config.allowSocial) {
      return reply(
        `Your Discord account is Community Verified (${points}/${SOCIAL_MAX_POINTS}), but this server hasn't enabled verification without a wallet. Ask an admin to run \`/setup social:true\`, or link a wallet pass instead.`,
      );
    }
    if (sealed && meetsSocialThreshold(points)) {
      const grant = await plans.checkGrantAllowed(guildId, userId);
      if (!grant.allowed) {
        return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
      }
      // P2-1: reserve the Free slot atomically before granting.
      if (!(await plans.reserveFreeGrantSlot(guildId, userId))) {
        return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
      }
      const granted = await grantRole(guildId, userId, config.roleId);
      if (!granted.ok) {
        return reply(
          `You're Community Verified (${points}/${SOCIAL_MAX_POINTS}), but I couldn't grant the role. An admin should check that my role sits **above** the Verified Human role, then run \`/verify\` again.`,
        );
      }
      // Stage 6: same as the wallet path — the role is granted, so a
      // DB failure here must not report a broken verification.
      await recordGrant(guildId, userId, socialLink.socialPassId).catch((error: unknown) => {
        console.error("[discord] recordGrant failed after role granted", discordIdHash("guild", guildId), discordIdHash("user", userId), maskSensitiveInText((error as Error)?.message ?? String(error)));
      });
      return reply(
        `✅ Community Verified — score ${points}/${SOCIAL_MAX_POINTS}. The <@&${config.roleId}> role is yours. (Discord-only proof, up to 40 points — not the Verified Human seal. Re-verify within ${SOCIAL_REVERIFY_DAYS} days to keep it.)`,
      );
    }
    // Seal lost on re-verification: remove role + grant if one existed.
    await removeGrant(guildId, userId);
    await removeRole(guildId, userId, config.roleId).catch(() => null);
    return reply(
      `Your Discord account scores ${points}/${SOCIAL_MAX_POINTS} on re-check (Community Verified needs ${SOCIAL_SEAL_POINTS}, from at least 3 signals, with a 180+ day old account and 60+ days in this server) — the seal is no longer active and the role was removed. Grow your standing here, then run \`/verify\` again, or verify with a wallet for the full 0–100 score.`,
    );
  }
  // No wallet link and no social link: maybe a wallet-free identity
  // (Google/passkey + human check) linked this Discord account on the
  // website. That earns the guild's DISTINCT Basic Verified role —
  // never the Verified Human role. The state is read fresh from the
  // DB, so an expired or revoked human check does not grant.
  const identityLink = await lib.getIdentityLinkByDiscordUser(userId);
  if (identityLink) {
    const { getVerificationState } = await import("@/lib/verification");
    const state = await getVerificationState(identityLink.identityId).catch(() => null);
    const decision = state
      ? lib.decideBasicGrant(
          { basicVerified: state.basicVerified, verifiedHuman: state.verifiedHuman, revoked: state.revoked },
          config,
        )
      : { allowed: false, roleId: null, reason: "basic-not-verified" as const };
    if (decision.allowed && decision.roleId) {
      const grant = await plans.checkGrantAllowed(guildId, userId);
      if (!grant.allowed) {
        return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
      }
      if (!(await plans.reserveFreeGrantSlot(guildId, userId))) {
        return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
      }
      const granted = await grantRole(guildId, userId, decision.roleId);
      if (!granted.ok) {
        return reply(
          `You're Basic Verified, but I couldn't grant the role. An admin should check that my role sits **above** the Basic Verified role, then run \`/verify\` again.`,
        );
      }
      await recordGrant(guildId, userId, `identity:${identityLink.identityId}`).catch((error: unknown) => {
        console.error("[discord] recordGrant failed after role granted", discordIdHash("guild", guildId), discordIdHash("user", userId), maskSensitiveInText((error as Error)?.message ?? String(error)));
      });
      return reply(
        `✅ Basic Verified — the <@&${decision.roleId}> role is yours. (Authenticated account + human check passed — not the Verified Human seal. The check expires; re-verify at spiralid.com/verify to keep it.)`,
      );
    }
    if (state?.revoked) {
      // Revocation propagates: drop the grant and the basic role.
      await lib.removeGrant(guildId, userId);
      if (config.basicRoleId) {
        await lib.removeRole(guildId, userId, config.basicRoleId).catch(() => null);
      }
      return reply(
        "Your Spiral ID verification was revoked. Re-verify at spiralid.com/verify, then run `/verify` again.",
      );
    }
    if (decision.reason === "no-basic-role-configured") {
      return reply(
        "You're linked as Basic Verified, but this server hasn't picked a Basic Verified role yet. Ask an admin to run `/setup` with a `basic_role`.",
      );
    }
    // Expired human check (or no fresh state): fall through to a
    // fresh link so the member can re-do the human check on the
    // website and link again — the link page offers the basic path.
  }
  // No link yet: the Free plan's monthly cap is on *verified* members,
  // so block issuing a fresh link once the cap is hit — signing a wallet
  // message that can't grant the role would waste the member's time.
  const grant = await plans.checkGrantAllowed(guildId, userId);
  if (!grant.allowed) {
    return reply(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)));
  }
  const code = await createLinkCode(userId, guildId);
  return reply(
    "Prove you're human — one free wallet signature, no documents, no biometrics. This link is yours alone and expires in 15 minutes:\n" +
      (config.allowSocial
        ? "No wallet? Open the same link and choose **Verify without a wallet** — your Discord account age does the proving (up to 40 points, Community Verified seal)."
        : "No wallet? Ask an admin to enable it with `/setup social:true` — then this same link offers a no-wallet option.") +
      "\nSigned in with Google or a passkey instead? The same link lets you pass the human check and link as **Basic Verified** (authenticated account + human check — not the Verified Human seal).",
    [
      {
        type: 1,
        components: [
          { type: 2, style: 5, label: "Verify on spiralid.com", url: linkUrl(code) },
        ],
      },
    ],
  );
}

async function handleCheck(lib: typeof import("@/lib/discord"), guildId: string, userId: string) {
  const { getGuildConfig, getLinkByDiscordUser, getStoredPassScore, getSocialLinkByDiscordUser, getStoredSocialPassScore, meetsThreshold } = lib;
  const { SOCIAL_MAX_POINTS, SOCIAL_SEAL_POINTS } = await import("@/lib/social");
  const config = await getGuildConfig(guildId);
  const link = await getLinkByDiscordUser(userId);
  if (link) {
    const pass = await getStoredPassScore(link.passId);
    const scorePct = scoreToPct(pass?.score ?? 0);
    // D4 (audit 2026-12-26): /check names the same seal the role
    // grant uses — the fresh verification state, not the stored
    // score alone. A revoked verification shows as lost, even when
    // the stored score still passes the bar. When the state cannot
    // be read at all, the display falls back to the stored score
    // seal (display only — the grant paths stay fail-closed).
    const { getWalletAddressForPass, getVerificationStateForWalletAddress } =
      await import("@/lib/verification");
    const walletAddress = await getWalletAddressForPass(link.passId).catch(() => null);
    const state = walletAddress
      ? await getVerificationStateForWalletAddress(walletAddress).catch(() => null)
      : null;
    const revoked = state?.revoked ?? false;
    const sealActive = state ? state.verifiedHuman : (pass?.isVerified ?? false);
    const seal = revoked
      ? "Verified Human seal revoked — re-verify at spiralid.com/verify"
      : sealActive
        ? "Verified Human seal active"
        : "seal not earned yet (score 50+ is one part of the bar)";
    const threshold = revoked
      ? "role grant blocked until you re-verify"
      : config
        ? meetsThreshold(pass?.score ?? 0, config.minScore)
          ? `meets this server's ${config.minScore}-point bar`
          : `below this server's ${config.minScore}-point bar`
        : "this server has no Spiral ID setup yet";
    return reply(`Spiral ID status: score **${scorePct}/100**, ${seal}, ${threshold}.`);
  }
  const socialLink = await getSocialLinkByDiscordUser(userId);
  if (socialLink) {
    const social = await getStoredSocialPassScore(socialLink.socialPassId);
    const points = scoreToPct(social?.score ?? 0);
    const seal = social?.sealed
      ? `Community Verified seal active (${SOCIAL_SEAL_POINTS}/${SOCIAL_MAX_POINTS})`
      : `Community Verified seal not earned yet (${SOCIAL_SEAL_POINTS}/${SOCIAL_MAX_POINTS} needed)`;
    const allowed = config?.allowSocial ? "this server allows no-wallet verification" : "this server has NOT enabled no-wallet verification";
    const { getSocialPassByDiscordUser, isSocialStale, SOCIAL_REVERIFY_DAYS } = await import("@/lib/social");
    const pass = await getSocialPassByDiscordUser(userId);
    const lastChecked = pass?.updatedAt
      ? ` Last verified ${formatDateShort(pass.updatedAt)}`
      : "";
    const stale = pass && isSocialStale(pass.updatedAt)
      ? ` — verification is over ${SOCIAL_REVERIFY_DAYS} days old, run \`/verify\` to re-check.`
      : "";
    return reply(`Spiral ID status (no wallet): score **${points}/${SOCIAL_MAX_POINTS}**, ${seal}, ${allowed}.${lastChecked}${stale}`);
  }
  const identityLink = await lib.getIdentityLinkByDiscordUser(userId);
  if (identityLink) {
    const { getVerificationState } = await import("@/lib/verification");
    const state = await getVerificationState(identityLink.identityId).catch(() => null);
    if (!state) return reply("Spiral ID status: linked as Basic Verified, but your verification state couldn't be read. Try again in a minute.");
    const level = state.revoked
      ? "Basic Verified revoked — re-verify at spiralid.com/verify"
      : state.basicVerified
        ? `Basic Verified active (authenticated account + human check passed${state.humanCheckExpiresAt ? `, check expires ${formatDateShort(state.humanCheckExpiresAt)}` : ""})`
        : "Basic Verified not active — human check expired or missing, pass it again at spiralid.com/verify";
    const role = config?.basicRoleId
      ? "this server grants the Basic Verified role"
      : "this server hasn't picked a Basic Verified role yet";
    return reply(`Spiral ID status (no wallet): ${level}, ${role}.`);
  }
  return reply("No Spiral Pass linked to this Discord account yet. Run `/verify` to link one.");
}

async function handleUnlink(lib: typeof import("@/lib/discord"), userId: string) {
  const { getLinkByDiscordUser, getSocialLinkByDiscordUser, getIdentityLinkByDiscordUser, deleteLink, removeRole } = lib;
  const link = await getLinkByDiscordUser(userId);
  const socialLink = await getSocialLinkByDiscordUser(userId);
  const identityLink = await getIdentityLinkByDiscordUser(userId);
  if (!link && !socialLink && !identityLink) return reply("No Spiral Pass is linked to this Discord account.");
  const grants = await deleteLink(userId);
  await Promise.all(grants.map((g) => removeRole(g.guildId, userId, g.roleId)));
  return reply(
    "Unlinked. Your Spiral ID roles were removed where Spiral ID granted them. Run `/verify` anytime to link again.",
  );
}

async function handleSetup(lib: typeof import("@/lib/discord"), interaction: Interaction, guildId: string) {
  const { setGuildConfig } = lib;
  if (!isAdmin(interaction)) {
    return reply("Only members with **Manage Server** can run `/setup`.");
  }
  const options = interaction.data?.options ?? [];
  const roleId = options.find((o) => o.name === "role")?.value;
  const minScoreRaw = options.find((o) => o.name === "min_score")?.value;
  const socialRaw = options.find((o) => o.name === "social")?.value;
  const basicRoleRaw = options.find((o) => o.name === "basic_role")?.value;
  if (typeof roleId !== "string" || !/^\d{5,25}$/.test(roleId)) {
    return reply("Pick the role verified humans should get: `/setup role:@Verified Human`.");
  }
  const basicRoleId =
    typeof basicRoleRaw === "string" && /^\d{5,25}$/.test(basicRoleRaw) ? basicRoleRaw : undefined;
  if (basicRoleRaw !== undefined && basicRoleId === undefined) {
    return reply("That basic role doesn't look like a role — pick it from the role list: `/setup role:@Verified Human basic_role:@Basic Verified`.");
  }
  if (basicRoleId === roleId) {
    return reply("The Basic Verified role must be a different role from the Verified Human role.");
  }
  let minScore =
    typeof minScoreRaw === "number"
      ? Math.max(0, Math.min(100, Math.round(minScoreRaw)))
      : DEFAULT_MIN_SCORE;
  // Custom minimum score is a paid-plan feature; Free stays at the seal bar.
  const plans = await import("@/lib/plans");
  const guildPlan = await plans.getGuildPlan(guildId);
  let customNote = "";
  if (minScore !== DEFAULT_MIN_SCORE && !plans.PLANS[guildPlan.plan].customMinScore) {
    minScore = DEFAULT_MIN_SCORE;
    customNote =
      " A custom minimum score needs the Community plan ($9/month) — this server is on Free, so the bar stays at 50. Email support@spiralid.com to upgrade.";
  }
  await setGuildConfig(
    guildId,
    roleId,
    minScore,
    typeof socialRaw === "boolean" ? socialRaw : undefined,
    basicRoleId,
  );
  const { SOCIAL_SEAL_POINTS, SOCIAL_MAX_POINTS } = await import("@/lib/social");
  const basicState =
    basicRoleId !== undefined
      ? ` Basic Verified role is now <@&${basicRoleId}>: members signed in with Google or a passkey who pass the human check get that role (authenticated account + antibot check — not the Verified Human seal).`
      : "";
  const socialState =
    typeof socialRaw === "boolean"
      ? socialRaw
        ? ` No-wallet verification is now **on**: members without a wallet can earn the Community Verified seal (${SOCIAL_SEAL_POINTS}/${SOCIAL_MAX_POINTS}, Discord account age + time here + roles) and get this role too.`
        : " No-wallet verification is now **off**: only wallet passes earn this role."
      : "";
  return reply(
    `Done. Members who prove humanity with a score of **${minScore}+** get <@&${roleId}>.` + customNote + socialState + basicState + " " +
      "One thing to check: in Server Settings → Roles, drag the **Spiral ID** bot role **above** that role, or Discord won't let me grant it. " +
      "Members start with `/verify`.",
  );
}

async function handleStats(lib: typeof import("@/lib/discord"), interaction: Interaction, guildId: string) {
  const { getGuildConfig, guildStats } = lib;
  if (!isAdmin(interaction)) {
    return reply("Only members with **Manage Server** can run `/stats`.");
  }
  const config = await getGuildConfig(guildId);
  if (!config) {
    return reply("Spiral ID isn't set up here yet. Run `/setup` first.");
  }
  const stats = await guildStats(guildId);
  const plans = await import("@/lib/plans");
  const guildPlan = await plans.getGuildPlan(guildId);
  const used = await plans.monthlyVerifiedCount(guildId);
  const planDef = plans.PLANS[guildPlan.plan];
  const usage =
    planDef.monthlyLimit === null
      ? `${used} verified this month (unlimited)`
      : `${used}/${planDef.monthlyLimit} verified this month`;
  return reply(
    `Plan **${planDef.name}** — ${usage}. ` +
      `**${stats.granted}** member${stats.granted === 1 ? "" : "s"} verified with Spiral ID in this server ` +
      `(role <@&${config.roleId}>, minimum score ${config.minScore}). ` +
      `No-wallet verification: ${config.allowSocial ? "on (Community Verified, 28/40)" : "off"}.`,
  );
}

export async function POST(request: Request) {
  const { publicKey } = discordConfig();
  if (!publicKey) {
    // Honest not-configured state; the rest of the site is unaffected.
    return NextResponse.json(
      { success: false, error: { message: "Discord bot not configured yet", code: "NOT_CONFIGURED" } },
      { status: 503 },
    );
  }
  const signature = request.headers.get("x-signature-ed25519") ?? "";
  const timestamp = request.headers.get("x-signature-timestamp") ?? "";
  const rawBody = await request.text();
  if (rawBody.length > 65_536) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }
  discordDebug("[discord] post arrival", { sigLen: signature.length, tsLen: timestamp.length, bodyLen: rawBody.length });
  if (!verifyDiscordSignature(publicKey, signature, timestamp, rawBody)) {
    discordDebug("[discord] signature rejected", { sigLen: signature.length, tsLen: timestamp.length, bodyLen: rawBody.length });
    // Stage 2: repeated bad signatures from one IP escalate 401 -> 429.
    // Discord itself always signs correctly; a flood of unsigned
    // junk gets throttled instead of burning Ed25519 verifies.
    const { recordAbuseStrike, logAbuse } = await import("@/lib/abuse");
    if (await recordAbuseStrike(request, "discord-interaction")) {
      logAbuse("discord-interaction", request, "repeated invalid interaction signatures");
      return NextResponse.json({ error: "too many requests" }, { status: 429 });
    }
    return NextResponse.json({ error: "invalid request signature" }, { status: 401 });
  }

  let interaction: Interaction;
  try {
    interaction = JSON.parse(rawBody) as Interaction;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  // PING — Discord validating the endpoint. Also our cue to make sure
  // slash commands are registered (idempotent, fire-and-forget).
  if (interaction.type === 1) {
    discordDebug("[discord] ping ok");
    after(async () => {
      const lib = await import("@/lib/discord");
      await lib.ensureCommandsRegistered();
    });
    return NextResponse.json({ type: 1 });
  }
  if (interaction.type !== 2) {
    return NextResponse.json({ type: 1 });
  }

  discordDebug("[discord] interaction received", interaction.data?.name ?? interaction.type);
  const guildId = interaction.guild_id;
  const userId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!guildId || !userId) {
    return NextResponse.json({ type: 4, data: { content: "Spiral ID commands work inside a server, not in DMs.", flags: EPHEMERAL } });
  }

  // Discord kills interactions not answered within 3s; cold start +
  // DB schema check can exceed that. Defer immediately (ephemeral),
  // do the work in after(), then edit the original response.
  const run = async (): Promise<ReplyPayload> => {
    try {
      const [lib, http] = await Promise.all([import("@/lib/discord"), import("@/lib/http")]);
      if (!(await http.rateLimit(`discord-interaction:${userId}`, http.RATE_LIMIT_20_PER_MIN, http.RATE_LIMIT_WINDOW_1M_MS))) {
        return reply("Slow down a little — try again in a minute.");
      }
      switch (interaction.data?.name) {
        case "verify": return await handleVerify(lib, guildId, userId);
        case "check": return await handleCheck(lib, guildId, userId);
        case "unlink": return await handleUnlink(lib, userId);
        case "setup": return await handleSetup(lib, interaction, guildId);
        case "stats": return await handleStats(lib, interaction, guildId);
        default: return reply("Unknown command. Try `/verify`.");
      }
    } catch (error) {
      console.error("[discord] interaction failed", interaction.data?.name, maskSensitiveInText((error as Error)?.message ?? String(error)));
      return reply("Something broke on our side. Try again in a minute.");
    }
  };

  // Race the handler against ~2s: fast commands answer directly
  // (type 4), avoiding the webhook edit entirely. Slow ones defer
  // (type 5) and finish in after() with the same in-flight promise,
  // so the handler never runs twice.
  const startedAt = Date.now();
  const work = run();
  const raced = await Promise.race([
    work.then((payload) => ({ done: true as const, payload })),
    new Promise<{ done: false }>((resolve) => setTimeout(() => resolve({ done: false }), 2_000)),
  ]);
  if (raced.done) {
    discordDebug("[discord] direct reply", interaction.data?.name, Date.now() - startedAt);
    return NextResponse.json({ type: 4, data: { ...raced.payload, flags: EPHEMERAL } });
  }

  if (interaction.application_id && interaction.token) {
    const appId = encodeURIComponent(interaction.application_id);
    const token = encodeURIComponent(interaction.token);
    after(async () => {
      // N2: these per-request logs are gated behind
      // SPIRALID_DISCORD_DEBUG like the header comment promises —
      // they used to be unconditional console.info. Real failures
      // still log via console.error below.
      discordDebug("[discord] after start", interaction.data?.name);
      const payload = await work;
      discordDebug("[discord] after run done", interaction.data?.name);
      const webhook = `https://discord.com/api/v10/webhooks/${appId}/${token}`;
      try {
        const res = await fetch(`${webhook}/messages/@original`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        });
        discordDebug("[discord] followup edit", res.status);
        if (!res.ok) {
          console.error("[discord] followup edit failed", res.status, await res.text().catch(() => ""));
          // Fallback: post a fresh followup message on the same webhook.
          const post = await fetch(webhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...payload, flags: EPHEMERAL }),
            signal: AbortSignal.timeout(10_000),
          });
          discordDebug("[discord] followup post", post.status);
          if (!post.ok) console.error("[discord] followup post failed", post.status, await post.text().catch(() => ""));
        }
      } catch (error) {
        console.error("[discord] followup edit error", maskSensitiveInText((error as Error)?.message ?? String(error)));
      }
    });
    return NextResponse.json({ type: 5, data: { flags: EPHEMERAL } });
  }

  const payload = await work;
  return NextResponse.json({ type: 4, data: { ...payload, flags: EPHEMERAL } });
}
