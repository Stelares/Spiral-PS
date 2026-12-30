import { scoreToPct } from "@/lib/score";
import { z } from "zod";
import {
  consumeLinkCode,
  createIdentityLink,
  createLink,
  createSocialLink,
  decideBasicGrant,
  decideVerifiedHumanGrant,
  verifiedHumanMissingSummary,
  describeDiscordAccount,
  discordConfigured,
  getGuildConfig,
  getIdentityLinkByDiscordUser,
  getIdentityLinkByIdentity,
  getLinkByDiscordUser,
  getLinkByPass,
  getSocialLinkByDiscordUser,
  getSocialLinkByPass,
  getGuildName,
  grantMemberRole,
  meetsThreshold,
  peekLinkCode,
  unlinkDiscordUser,
  UNLINKED_DURING_VERIFY,
} from "@/lib/discord";
import { maskSensitiveInText } from "@/lib/mask";
import {
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  fail,
  guardIpLimit,
  guardOrigin,
  ok,
  rateLimit,
  readJson,
} from "@/lib/http";
import { getPassForAddress } from "@/lib/pass";
import { getSession, type SessionData } from "@/lib/session";
import {
  SOCIAL_SEAL_POINTS,
  computeSocialScore,
  getOrCreateSocialPass,
} from "@/lib/social";
import {
  recordSocialGuildVelocity,
  recordSocialVelocity,
  socialGuildWaveBlocked,
  socialVelocityBlocked,
  validFingerprint,
  velocityMessage,
} from "@/lib/abuse";

export const dynamic = "force-dynamic";

const Body = z.object({
  code: z.string().min(8).max(32),
  /** "wallet" (default, existing flow), "social" (no wallet) or
   *  "basic" (Google/passkey identity + fresh human check, no wallet). */
  method: z.enum(["wallet", "social", "basic"]).optional(),
  /** Optional device fingerprint (64-hex SHA-256, client-computed).
   *  Weak velocity signal only — never an identity, never a MAC
   *  (browsers do not expose one). */
  fp: z.string().optional(),
});

/** Discord accounts linked to the signed-in pass or identity. */
async function linkedDiscordUsers(session: SessionData): Promise<string[]> {
  const pass = session.address ? await getPassForAddress(session.address) : null;
  const links = [
    pass ? await getLinkByPass(pass.id) : null,
    session.identityId ? await getIdentityLinkByIdentity(session.identityId) : null,
  ];
  return [...new Set(links.flatMap((link) => (link ? [link.discordUserId] : [])))];
}

/**
 * What the link page shows before anyone confirms: the Discord account
 * and server behind the code, and the Discord account already linked to
 * the signed-in session. Reads only; the code stays unused. Names are
 * null when Discord does not answer.
 */
export async function GET(request: Request) {
  try {
    if (!discordConfigured()) {
      return fail("Discord bot not configured yet", 503, "NOT_CONFIGURED");
    }
    const limited = await guardIpLimit(request, "discord-link-info", RATE_LIMIT_20_PER_MIN, { limitMessage: "Too many attempts" });
    if (limited) return limited;
    const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
    const peeked = code.length >= 8 && code.length <= 32 ? await peekLinkCode(code) : null;
    const session = await getSession();
    const linked = session ? await linkedDiscordUsers(session) : [];
    const other = linked.find((id) => !peeked?.ok || id !== peeked.discordUserId);
    const [account, guildName, otherAccount] = await Promise.all([
      peeked?.ok ? describeDiscordAccount(peeked.discordUserId) : null,
      peeked?.ok ? getGuildName(peeked.guildId) : null,
      other ? describeDiscordAccount(other) : null,
    ]);
    return ok(
      {
        request: peeked?.ok ? { account, guildName } : null,
        otherLink: other ? { account: otherAccount } : null,
      },
      200,
      { "Cache-Control": "no-store" },
    );
  } catch (error) {
    console.error("[discord] link info failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    return fail("Internal server error", 500, "INTERNAL_ERROR");
  }
}

/** Unlinks Discord from the website side. The pass owner may not
 *  control the linked Discord account, so /unlink there is not enough. */
export async function DELETE(request: Request) {
  try {
    const origin = guardOrigin(request);
    if (origin) return origin;
    const limited = await guardIpLimit(request, "discord-unlink", RATE_LIMIT_10_PER_MIN, { limitMessage: "Too many attempts" });
    if (limited) return limited;
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHENTICATED");
    const linked = await linkedDiscordUsers(session);
    if (linked.length === 0) return fail("No Discord account is linked", 404, "NOT_LINKED");
    let serversFailed = 0;
    for (const discordUserId of linked) {
      serversFailed += (await unlinkDiscordUser(discordUserId)).serversFailed;
    }
    return ok({ unlinked: true, serversFailed });
  } catch (error) {
    console.error("[discord] unlink failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    return fail("Internal server error", 500, "INTERNAL_ERROR");
  }
}

/**
 * Completes a Discord link in one of two ways.
 *
 * Wallet (default, unchanged): the signed-in wallet owner presents the
 * single-use code Discord issued them. Anti-Sybil is enforced by the
 * 1:1 unique constraints — one pass per Discord account, one Discord
 * account per pass. The role is granted only to members who hold the
 * full Verified Human seal (linked wallet + score >= 50 + fresh human
 * check + wallet active 90+ days, read fresh from
 * lib/verification.ts) and whose score also meets the guild's
 * minimum score; linking alone never grants it.
 *
 * Social (no wallet): no website session exists — the single-use code
 * IS the authentication, because Discord issued it to exactly that
 * user (signed interaction) and it expires in 15 minutes. The server
 * scores the Discord account (account age from the snowflake +
 * guild join date from the bot REST API, max 40 points) and grants
 * the role only when the guild opted in (`/setup social:true`) and
 * the score reaches the 28-point Community Verified bar. A social
 * pass never earns the Verified Human seal and never counts as
 * verifiedHuman. One Discord account holds exactly one identity
 * total — wallet or social — enforced across both link tables.
 */
export async function POST(request: Request) {
  try {
    // The origin check stays first, but the IP limit cannot join
    // it in one guardedRoute() call: the discordConfigured() check
    // sits between them, so an unconfigured Discord answers 503
    // without consuming rate-limit budget — same as before.
    const origin = guardOrigin(request);
    if (origin) return origin;
    if (!discordConfigured()) {
      return fail("Discord bot not configured yet", 503, "NOT_CONFIGURED");
    }
    const limited = await guardIpLimit(request, "discord-link", RATE_LIMIT_20_PER_MIN, { limitMessage: "Too many attempts" });
    if (limited) return limited;
    const { code, method, fp } = Body.parse((await readJson(request)) ?? {});
    if (method === "social") return linkSocial(request, code.trim(), validFingerprint(fp));
    if (method === "basic") return linkBasic(request, code.trim());
    return linkWallet(request, code.trim());
  } catch (error) {
    console.error("[discord] link failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    return fail("Internal server error", 500, "INTERNAL_ERROR");
  }
}

async function linkSocial(request: Request, code: string, fingerprint: string | null) {
  // Peek first: preconditions are checked BEFORE the single-use code
  // is burned, so a "social not enabled" answer doesn't waste the
  // member's link — they can still use it with a wallet.
  const peeked = await peekLinkCode(code);
  if (!peeked.ok) {
    const message =
      peeked.reason === "expired"
        ? "That link expired. Run /verify in Discord for a fresh one."
        : peeked.reason === "used"
          ? "That link was already used. Run /verify in Discord for a fresh one."
          : "That link isn't valid. Run /verify in Discord for a fresh one.";
    return fail(message, 400, "LINK_CODE_INVALID");
  }
  if (!(await rateLimit(`discord-link-social:${peeked.discordUserId}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
    return fail("Too many attempts for this Discord account", 429, "RATE_LIMITED");
  }

  const config = await getGuildConfig(peeked.guildId);
  if (!config) {
    return fail("Spiral ID isn't set up in this server yet. An admin needs to run /setup first.", 400, "NOT_CONFIGURED");
  }
  if (!config.allowSocial) {
    return fail(
      "This server hasn't enabled verification without a wallet. Ask an admin to run /setup with social on, or verify with a wallet instead.",
      403,
      "SOCIAL_NOT_ENABLED",
    );
  }

  // One identity per Discord account, across both methods.
  const walletLink = await getLinkByDiscordUser(peeked.discordUserId);
  if (walletLink) {
    return fail(
      "That Discord account is already linked to a wallet Spiral Pass. Unlink it in Discord with /unlink first.",
      409,
      "ALREADY_LINKED",
    );
  }

  // Abuse velocity, checked BEFORE the code is burned (it needs only
  // the IP/fingerprint, not the code): many distinct Discord accounts
  // from one IP or one browser in a short window is the farming
  // pattern. Counts completed verifications only, so an attacker
  // cannot exhaust a victim's budget with failed attempts. A blocked
  // user can still verify with a wallet — the velocity cap never
  // blocks the strong path.
  const velocity = await socialVelocityBlocked(request, fingerprint);
  if (!velocity.allowed && velocity.reason) {
    return fail(velocityMessage(velocity.reason), 429, "SOCIAL_VELOCITY_BLOCKED");
  }

  // Join-wave check for this guild, also before the code is burned:
  // a burst of completed social verifications in one server in a
  // short window is the raid pattern. Wallet verification is
  // unaffected by this pause.
  if (await socialGuildWaveBlocked(peeked.guildId)) {
    return fail(velocityMessage("guild-wave"), 429, "SOCIAL_VELOCITY_BLOCKED");
  }

  const consumed = await consumeLinkCode(code);
  if (!consumed.ok) {
    return fail("That link was already used. Run /verify in Discord for a fresh one.", 400, "LINK_CODE_INVALID");
  }

  // Live score: snowflake age + guild member profile (join date,
  // roles, boosting). A null result means the Discord id itself is
  // unusable — never score a broken id as 0 and link it anyway.
  const result = await computeSocialScore(consumed.guildId, consumed.discordUserId);
  if (!result) {
    return fail("Could not read this Discord account. Run /verify in Discord for a fresh link.", 400, "SOCIAL_UNREADABLE");
  }
  const socialPass = await getOrCreateSocialPass({
    providerUserId: consumed.discordUserId,
    result,
  });

  const existingForPass = await getSocialLinkByPass(socialPass.id);
  if (existingForPass && existingForPass.discordUserId !== consumed.discordUserId) {
    return fail("This pass is already linked to a different Discord account.", 409, "ALREADY_LINKED");
  }
  const existingForUser = await getSocialLinkByDiscordUser(consumed.discordUserId);
  if (!existingForUser) {
    try {
      await createSocialLink(consumed.discordUserId, socialPass.id);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return fail("That Discord account or pass is already linked. One identity, one Discord.", 409, "ALREADY_LINKED");
      }
      throw error;
    }
  }
  // P2-8: count EVERY completed social verification — not just the
  // first link. A re-verification of an already-linked account is
  // still a completed verification and still counts toward the
  // IP/fingerprint day caps and the guild wave buckets (best-effort;
  // never fails the link).
  await recordSocialVelocity(request, fingerprint);
  await recordSocialGuildVelocity(consumed.guildId);

  let roleGranted = false;
  let roleError: string | null = null;
  // The full seal gate (points + >=3 groups + age floors), not points
  // alone: 28 points from 2 groups must NOT grant the role.
  if (result.sealed) {
    const plans = await import("@/lib/plans");
    const grant = await plans.checkGrantAllowed(consumed.guildId, consumed.discordUserId);
    if (!grant.allowed) {
      return fail(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)), 403, "PLAN_LIMIT_REACHED");
    }
    // P2-1: reserve the Free slot atomically before granting.
    if (!(await plans.reserveFreeGrantSlot(consumed.guildId, consumed.discordUserId))) {
      return fail(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)), 403, "PLAN_LIMIT_REACHED");
    }
    const granted = await grantMemberRole(consumed.guildId, consumed.discordUserId, config.roleId, socialPass.id);
    roleGranted = granted.ok;
    if (granted.unlinked) {
      return fail(UNLINKED_DURING_VERIFY, 409, "UNLINKED");
    }
    if (!granted.ok) {
      roleError =
        "Linked and Community Verified, but Discord refused the role grant. An admin should move the Spiral ID bot role above the Verified Human role, then run /verify again.";
    }
  }

  return ok({
    linked: true,
    method: "social",
    score: result.points,
    scoreMax: 40,
    isVerified: false,
    sealed: result.sealed,
    minScore: SOCIAL_SEAL_POINTS,
    meetsThreshold: result.sealed,
    roleGranted,
    roleError,
    breakdown: result.breakdown,
  });
}

async function linkWallet(request: Request, code: string) {
  const session = await getSession();
  if (!session || !session.address) return fail("Sign in with your wallet first", 401, "UNAUTHENTICATED");
  if (!(await rateLimit(`discord-link-address:${session.address}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
    return fail("Too many attempts for this wallet", 429, "RATE_LIMITED");
  }
  const pass = await getPassForAddress(session.address);
  if (!pass) return fail("Spiral Pass not found — verify first", 404, "NOT_FOUND");

  // Peek first, so a conflict the member can fix (unlink, then retry)
  // does not use up the single-use code.
  const peeked = await peekLinkCode(code);
  if (!peeked.ok) {
    const message =
      peeked.reason === "expired"
        ? "That link expired. Run /verify in Discord for a fresh one."
        : peeked.reason === "used"
          ? "That link was already used. Run /verify in Discord for a fresh one."
          : "That link isn't valid. Run /verify in Discord for a fresh one.";
    return fail(message, 400, "LINK_CODE_INVALID");
  }

  const scorePct = scoreToPct(pass.score);
  const config = await getGuildConfig(peeked.guildId);
  const minScore = config?.minScore ?? 50;

  const existingForUser = await getLinkByDiscordUser(peeked.discordUserId);
  const existingForPass = await getLinkByPass(pass.id);
  // A Discord account linked to a social pass cannot also take a wallet pass.
  const existingSocial = await getSocialLinkByDiscordUser(peeked.discordUserId);
  if (existingSocial) {
    return fail(
      "That Discord account is already linked to a no-wallet (Community Verified) pass. Unlink it in Discord with /unlink first.",
      409,
      "ALREADY_LINKED",
    );
  }
  if (existingForUser && existingForUser.passId !== pass.id) {
    return fail(
      "That Discord account is already linked to a different Spiral Pass. Unlink it in Discord with /unlink first.",
      409,
      "ALREADY_LINKED",
    );
  }
  if (existingForPass && existingForPass.discordUserId !== peeked.discordUserId) {
    return fail(
      "This Spiral Pass is already linked to a different Discord account. One pass, one Discord — unlink the other account first.",
      409,
      "LINKED_ELSEWHERE",
    );
  }
  const consumed = await consumeLinkCode(code);
  if (!consumed.ok) {
    return fail("That link was already used. Run /verify in Discord for a fresh one.", 400, "LINK_CODE_INVALID");
  }
  if (!existingForUser) {
    try {
      await createLink(consumed.discordUserId, pass.id);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return fail(
          "That Discord account or pass is already linked. One pass, one Discord.",
          409,
          "ALREADY_LINKED",
        );
      }
      throw error;
    }
  }

  let roleGranted = false;
  let roleError: string | null = null;
  // D4 (audit 2026-12-26): the Verified Human role follows the SAME
  // bar as the seal — the fresh verification state from
  // lib/verification.ts (the same helper the public API uses), not
  // the score alone. A 1-day-old wallet with 80 points, or a 90-day
  // wallet whose human check expired, holds no seal and gets no
  // role. The guild's minimum score still applies on top: a paid
  // plan's higher bar is a floor-raiser, never a replacement.
  // A state read that fails returns no seal (fail-closed for the
  // role); the link itself already succeeded above.
  const walletAddress = pass.ownerAddress ?? session.address;
  const verificationState = walletAddress
    ? await import("@/lib/verification")
        .then((v) => v.getVerificationStateForWalletAddress(walletAddress))
        .catch(() => null)
    : null;
  const decision = decideVerifiedHumanGrant(
    {
      verifiedHuman: verificationState?.verifiedHuman ?? false,
      revoked: verificationState?.revoked ?? false,
    },
    config,
    scorePct,
  );
  if (decision.reason === "verification-revoked") {
    roleError =
      "Your Spiral ID verification was revoked (for example, the wallet was unlinked). Re-verify at spiralid.com/verify, then run /verify in Discord again.";
  } else if (decision.reason === "verified-human-not-earned") {
    roleError =
      `Linked, but your score is ${scorePct}/100 and the Verified Human seal also needs ` +
      `${verifiedHumanMissingSummary(verificationState?.missing ?? [])}. ` +
      "Re-verify at spiralid.com/verify, then run /verify in Discord again.";
  } else if (decision.reason === "below-guild-min-score") {
    roleError =
      `Linked, but your score is ${scorePct}/100 and this server asks for ${config?.minScore}. ` +
      "Grow your on-chain activity, hit Recheck Score on spiralid.com, then run /verify in Discord again.";
  }
  if (config && decision.allowed) {
    // Defense in depth: the Free monthly cap is also checked here,
    // in case the cap was hit between /verify and the wallet signature.
    const plans = await import("@/lib/plans");
    const grant = await plans.checkGrantAllowed(consumed.guildId, consumed.discordUserId);
    if (!grant.allowed) {
      return fail(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)), 403, "PLAN_LIMIT_REACHED");
    }
    // P2-1: reserve the Free slot atomically before granting.
    if (!(await plans.reserveFreeGrantSlot(consumed.guildId, consumed.discordUserId))) {
      return fail(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)), 403, "PLAN_LIMIT_REACHED");
    }
    const granted = await grantMemberRole(consumed.guildId, consumed.discordUserId, config.roleId, pass.id);
    roleGranted = granted.ok;
    if (granted.unlinked) {
      return fail(UNLINKED_DURING_VERIFY, 409, "UNLINKED");
    }
    if (!granted.ok) {
      roleError =
        "Linked and verified, but Discord refused the role grant. An admin should move the Spiral ID bot role above the Verified Human role, then run /verify again.";
    }
  }

  return ok({
    linked: true,
    method: "wallet",
    score: scorePct,
    scoreMax: 100,
    isVerified: pass.isVerified,
    sealed: pass.isVerified,
    /** Full-bar seal state (D4): the role above is granted only
     *  when this is true — score alone (isVerified/sealed) is not
     *  the seal. */
    verifiedHuman: verificationState?.verifiedHuman ?? false,
    minScore,
    meetsThreshold: meetsThreshold(pass.score, minScore),
    roleGranted,
    roleError,
  });
}

/**
 * Basic (no wallet): a signed-in Google/passkey identity that passed
 * the Turnstile human check links this Discord account to the
 * identity. The single-use code IS the Discord-side authentication
 * (Discord issued it to exactly that user, 15-minute expiry), and
 * the identity session is the website-side authentication. The
 * grant is the guild's DISTINCT Basic Verified role — never the
 * Verified Human role. One Discord account holds exactly one
 * identity total (wallet, social or identity link).
 */
async function linkBasic(request: Request, code: string) {
  const session = await getSession();
  if (!session || !session.identityId) {
    return fail("Sign in with Google or a passkey first", 401, "IDENTITY_REQUIRED");
  }
  if (!(await rateLimit(`discord-link-basic:${session.identityId}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
    return fail("Too many attempts for this account", 429, "RATE_LIMITED");
  }
  // Fresh state from the DB — a stale or expired human check does
  // not link. The human check itself is the evidence; no wallet
  // is required for this path.
  const { getVerificationState } = await import("@/lib/verification");
  const state = await getVerificationState(session.identityId).catch(() => null);
  if (!state || !state.basicVerified) {
    return fail(
      "Pass the human check first at spiralid.com/verify — then come back here to link as Basic Verified.",
      403,
      "BASIC_NOT_VERIFIED",
    );
  }

  const peeked = await peekLinkCode(code);
  if (!peeked.ok) {
    const message =
      peeked.reason === "expired"
        ? "That link expired. Run /verify in Discord for a fresh one."
        : peeked.reason === "used"
          ? "That link was already used. Run /verify in Discord for a fresh one."
          : "That link isn't valid. Run /verify in Discord for a fresh one.";
    return fail(message, 400, "LINK_CODE_INVALID");
  }
  const config = await getGuildConfig(peeked.guildId);
  if (!config) {
    return fail("Spiral ID isn't set up in this server yet. An admin needs to run /setup first.", 400, "NOT_CONFIGURED");
  }
  // One identity per Discord account, across all three methods.
  const walletLink = await getLinkByDiscordUser(peeked.discordUserId);
  if (walletLink) {
    return fail(
      "That Discord account is already linked to a wallet Spiral Pass. Unlink it in Discord with /unlink first.",
      409,
      "ALREADY_LINKED",
    );
  }
  const socialLink = await getSocialLinkByDiscordUser(peeked.discordUserId);
  if (socialLink) {
    return fail(
      "That Discord account is already linked to a no-wallet (Community Verified) pass. Unlink it in Discord with /unlink first.",
      409,
      "ALREADY_LINKED",
    );
  }
  const existingForUser = await getIdentityLinkByDiscordUser(peeked.discordUserId);
  if (existingForUser && existingForUser.identityId !== session.identityId) {
    return fail(
      "That Discord account is already linked to a different Spiral ID account. Unlink it in Discord with /unlink first.",
      409,
      "ALREADY_LINKED",
    );
  }
  const existingForIdentity = await getIdentityLinkByIdentity(session.identityId);
  if (existingForIdentity && existingForIdentity.discordUserId !== peeked.discordUserId) {
    return fail(
      "This Spiral ID account is already linked to a different Discord account. One account, one Discord — unlink the other account first.",
      409,
      "LINKED_ELSEWHERE",
    );
  }

  const consumed = await consumeLinkCode(code);
  if (!consumed.ok) {
    return fail("That link was already used. Run /verify in Discord for a fresh one.", 400, "LINK_CODE_INVALID");
  }
  if (!existingForUser) {
    try {
      await createIdentityLink(consumed.discordUserId, session.identityId);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return fail("That Discord account or identity is already linked. One identity, one Discord.", 409, "ALREADY_LINKED");
      }
      throw error;
    }
  }

  // Grant the guild's DISTINCT Basic Verified role when configured.
  // decideBasicGrant never returns the Verified Human role id.
  const decision = decideBasicGrant(
    { basicVerified: state.basicVerified, verifiedHuman: state.verifiedHuman, revoked: state.revoked },
    config,
  );
  let roleGranted = false;
  let roleError: string | null = null;
  if (decision.allowed && decision.roleId) {
    const plans = await import("@/lib/plans");
    const grant = await plans.checkGrantAllowed(consumed.guildId, consumed.discordUserId);
    if (!grant.allowed) {
      return fail(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)), 403, "PLAN_LIMIT_REACHED");
    }
    if (!(await plans.reserveFreeGrantSlot(consumed.guildId, consumed.discordUserId))) {
      return fail(plans.freeLimitMessage(grant.used, Number(grant.limitLabel)), 403, "PLAN_LIMIT_REACHED");
    }
    const granted = await grantMemberRole(consumed.guildId, consumed.discordUserId, decision.roleId, `identity:${session.identityId}`);
    roleGranted = granted.ok;
    if (granted.unlinked) {
      return fail(UNLINKED_DURING_VERIFY, 409, "UNLINKED");
    }
    if (!granted.ok) {
      roleError =
        "Linked and Basic Verified, but Discord refused the role grant. An admin should move the Spiral ID bot role above the Basic Verified role, then run /verify again.";
    }
  } else if (decision.reason === "no-basic-role-configured") {
    roleError =
      "Linked as Basic Verified, but this server hasn't picked a Basic Verified role yet. Ask an admin to run /setup with a basic_role.";
  }

  return ok({
    linked: true,
    method: "basic",
    score: 0,
    scoreMax: 100,
    isVerified: false,
    sealed: false,
    basicVerified: true,
    humanCheckExpiresAt: state.humanCheckExpiresAt,
    minScore: 0,
    meetsThreshold: decision.allowed,
    roleGranted,
    roleError,
  });
}
