import { z } from "zod";
import { fail, guardIpLimit, guardOrigin, handleError, ok, readJson } from "@/lib/http";
import { isPlanId, type PlanId } from "@/lib/plans";
import {
  GUILD_CHECKOUT_TOKEN_TTL_MS,
  guildCheckoutUrl,
  signGuildCheckoutToken,
  stripePaymentLink,
} from "@/lib/stripe";

export const dynamic = "force-dynamic";

/** Admin checks per IP, per minute. Each check costs up to two
 *  Discord REST calls, so a flood here is a flood on Discord too. */
export const GUILD_CHECK_IP_RATE_LIMIT = 10;

const guildCheckSchema = z.object({
  guild_id: z.string().regex(/^\d{17,20}$/, "Invalid Discord server ID"),
  plan: z.string(),
});

/**
 * Pre-checkout guild validation (guild_id decision, 2026-12-18).
 *
 * The buyer picks a Discord server on /pricing before paying. This
 * route proves, server-side, that the requester is actually an
 * admin of that guild — using the bot token and the requester's
 * linked Discord account (lib/discord.ts getGuildAdminStatus) —
 * and mints a signed guild token for the Stripe Payment Link
 * (`client_reference_id`). The webhook trusts ONLY that token.
 *
 * Outcomes:
 * - verified: the requester is an admin; the response carries the
 *   checkout URL with the signed token. The plan auto-activates on
 *   that server when the payment lands.
 * - needs_link: the requester is signed out or has no Discord
 *   account linked to their Spiral Pass, so adminship cannot be
 *   proven from the session. Not an error: the buyer can still
 *   check out (plain link, no binding) and pick the server on the
 *   confirmation page via the claim flow.
 * - 503 DISCORD_UNAVAILABLE / CHECKOUT_UNAVAILABLE: Discord or
 *   checkout is down, or no signing secret is configured. Same
 *   fallback as needs_link — checkout without a binding, never a
 *   blocked purchase.
 * - 403 NOT_AN_ADMIN / NOT_A_MEMBER, 404 GUILD_NOT_FOUND: the
 *   server was checked and the requester fails it. The buyer picks
 *   another server or adds the bot first.
 */
export async function POST(request: Request) {
  try {
    // Same origin contract as stripe/claim ("Invalid origin" /
    // INVALID_ORIGIN); the IP limit runs after the body is parsed
    // and the plan is checked as a paid plan.
    const origin = guardOrigin(request, { originMessage: "Invalid origin", originCode: "INVALID_ORIGIN" });
    if (origin) return origin;
    const body = guildCheckSchema.parse(await readJson(request));
    if (!isPlanId(body.plan) || body.plan === "free") {
      return fail("Choose a paid plan first", 400, "NOT_A_PAID_PLAN");
    }
    const limited = await guardIpLimit(request, "stripe-guild-check", GUILD_CHECK_IP_RATE_LIMIT, { limitMessage: "Too many attempts" });
    if (limited) return limited;
    const plan = body.plan as Exclude<PlanId, "free">;
    const link = stripePaymentLink(plan);
    if (!link) {
      return fail(
        "Checkout is unavailable right now — email support@spiralid.com",
        503,
        "CHECKOUT_UNAVAILABLE",
      );
    }
    const discord = await import("@/lib/discord");
    const discordUserId = await discord.getSessionDiscordUserId();
    if (!discordUserId) {
      return ok({
        status: "needs_link",
        guildId: body.guild_id,
        plan,
        checkoutUrl: link,
      });
    }
    const status = await discord.getGuildAdminStatus(body.guild_id, discordUserId);
    if (!status.ok) {
      switch (status.reason) {
        case "not-configured":
        case "discord-error":
          return fail(
            "Discord is unreachable right now — you can still check out and pick the server after paying.",
            503,
            "DISCORD_UNAVAILABLE",
          );
        case "guild-not-found":
          return fail(
            "We can't see that server — check the server ID and make sure the Spiral ID bot is added to it.",
            404,
            "GUILD_NOT_FOUND",
          );
        case "not-a-member":
          return fail(
            "That Discord account isn't a member of this server.",
            403,
            "NOT_A_MEMBER",
          );
      }
    }
    if (!status.isAdmin) {
      return fail(
        "That Discord account isn't an admin of this server. Only a server admin can buy a plan for it.",
        403,
        "NOT_AN_ADMIN",
      );
    }
    const token = signGuildCheckoutToken(body.guild_id);
    if (!token) {
      return fail(
        "Checkout is unavailable right now — you can still check out and pick the server after paying.",
        503,
        "CHECKOUT_UNAVAILABLE",
      );
    }
    const checkoutUrl = guildCheckoutUrl(link, token);
    if (!checkoutUrl) {
      return fail(
        "Checkout is unavailable right now — email support@spiralid.com",
        503,
        "CHECKOUT_UNAVAILABLE",
      );
    }
    return ok({
      status: "verified",
      guildId: body.guild_id,
      guildName: status.guildName,
      plan,
      checkoutUrl,
      expiresAt: new Date(Date.now() + GUILD_CHECKOUT_TOKEN_TTL_MS).toISOString(),
    });
  } catch (error) {
    return handleError(error);
  }
}
