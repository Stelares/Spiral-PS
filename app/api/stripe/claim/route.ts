import { z } from "zod";
import { decryptField, discordIdHash, hashesEqual, sha256Hex } from "@/lib/crypto";
import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_WINDOW_1M_MS, fail, guardIpLimit, guardOrigin, handleError, ok, rateLimit, readJson } from "@/lib/http";
import { activateOrder, getStripeOrder, withBillingLock } from "@/lib/billing";

export const dynamic = "force-dynamic";

/** Claim attempts per IP / per checkout session, per minute. The
 *  session_id + email proof is weak by design (see below), so
 *  brute-forcing session ids or spamming claims is rate-limited. */
export const CLAIM_IP_RATE_LIMIT = 10;
export const CLAIM_SESSION_RATE_LIMIT = 5;

const claimSchema = z.object({
  session_id: z.string().regex(/^cs_(live|test)_/, "Invalid checkout session"),
  guild_id: z.string().regex(/^\d{17,20}$/, "Invalid Discord server ID"),
  email: z.string().email("Invalid email"),
});

/**
 * Claim a paid Stripe order for a Discord server.
 *
 * After paying, the buyer lands on /pricing/success and enters the
 * Discord server ID + the email used at checkout. Two things must hold:
 * - The order is theirs: it exists (recorded by the Stripe webhook) and
 *   the email matches the one Stripe recorded.
 * - The server is theirs to act for. A checkout that picked its server
 *   first (signed token from /api/stripe/guild-check) already proved
 *   that, and the claim must be for the same server. Any other order
 *   needs a signed-in claimer whose linked Discord account is an admin
 *   of the target server; when Discord cannot be asked, the claim is
 *   retried later instead of allowed.
 *
 * Whether the order still counts and whether it improves the server's
 * plan is decided in lib/billing.ts. Claims are rate-limited per IP and
 * per checkout session, and every refusal is logged (session id prefix
 * and hashed guild id only, never the full id or the email).
 */
export async function POST(request: Request) {
  try {
    // The origin contract differs here ("Invalid origin" /
    // INVALID_ORIGIN, not the standard CSRF_REJECTED) and the IP
    // limit runs after the body is parsed — guardOrigin +
    // guardIpLimit keep both, in the same order.
    const origin = guardOrigin(request, { originMessage: "Invalid origin", originCode: "INVALID_ORIGIN" });
    if (origin) return origin;
    const body = claimSchema.parse(await readJson(request));
    const limited = await guardIpLimit(request, "stripe-claim", CLAIM_IP_RATE_LIMIT, { limitMessage: "Too many claim attempts" });
    if (limited) return limited;
    if (!(await rateLimit(`stripe-claim-session:${body.session_id}`, CLAIM_SESSION_RATE_LIMIT, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many claim attempts for this checkout", 429, "RATE_LIMITED");
    }
    const db = getDb();
    if (!db) return fail("Database not configured", 500, "DB_NOT_CONFIGURED");
    await ensureSchema(db);
    const order = await getStripeOrder(db, body.session_id);
    if (!order) return orderNotFound();
    // P2-5: customer_email is stored field-encrypted for orders
    // recorded after the fix; decryptField passes legacy plaintext
    // rows through unchanged, so both formats claim identically.
    // (A decrypt failure throws and surfaces as 500 via handleError,
    // same as the nonce path in /api/auth/verify — a server
    // misconfiguration, never a silent "wrong email".)
    // P2-8 (2026-12-28): the checkout-email comparison is
    // timing-safe — both sides are lowercased, SHA-256-hashed and
    // compared with hashesEqual, so no length/prefix timing leaks
    // which email is on file.
    if (
      !order.customerEmail ||
      !hashesEqual(
        sha256Hex(decryptField(order.customerEmail).toLowerCase()),
        sha256Hex(body.email.toLowerCase()),
      )
    ) {
      console.error("[stripe] claim email mismatch", body.session_id.slice(0, 12), discordIdHash("guild", body.guild_id));
      return fail(
        "That email doesn't match the one used at checkout",
        403,
        "EMAIL_MISMATCH",
      );
    }
    if (order.guildId && order.guildId !== body.guild_id) {
      return logged("guild mismatch", body, fail(
        "This payment was made for a different server. Email support@spiralid.com to move it.",
        409,
        "GUILD_MISMATCH",
      ));
    }
    const refused = await checkClaimer(body, order.guildId !== null);
    if (refused) return refused;

    const outcome = await withBillingLock(db, (client) => activateOrder(client, body.session_id, body.guild_id));
    if (!outcome.ok) {
      switch (outcome.reason) {
        case "not-found":
          return orderNotFound();
        case "already-claimed":
          return logged("already claimed", body, fail(
            "This payment is already active on another server. Email support@spiralid.com to move it.",
            409,
            "ALREADY_CLAIMED",
          ));
        case "ended":
          return logged("order ended", body, fail(
            "This payment no longer covers a plan — the subscription ended or the payment was returned. Choose a plan on /pricing to start again.",
            409,
            "ORDER_ENDED",
          ));
        case "hold":
          return logged("order on hold", body, fail(
            "Stripe hasn't confirmed the money for this payment. It activates once the payment goes through — check your Stripe receipt or email support@spiralid.com.",
            409,
            "ORDER_ON_HOLD",
          ));
        case "campaign-ended":
          return logged("campaign ended", body, fail(
            "This campaign's 30 days are over. Email support@spiralid.com if that looks wrong.",
            409,
            "CAMPAIGN_ENDED",
          ));
        case "plan-already-active":
          return logged("plan already active", body, fail(
            "This server already has an active plan that covers this one, so nothing changed. You can use this payment on another server, or here once the current plan ends.",
            409,
            "PLAN_ALREADY_ACTIVE",
          ));
      }
    }
    console.log("[stripe] claim succeeded", body.session_id.slice(0, 12), outcome.plan, discordIdHash("guild", body.guild_id));
    return ok({
      plan: outcome.plan,
      guildId: body.guild_id,
      endsAt: outcome.endsAt ? outcome.endsAt.toISOString() : null,
    });
  } catch (error) {
    return handleError(error);
  }
}

type ClaimBody = z.infer<typeof claimSchema>;

function logged(reason: string, body: ClaimBody, response: Response): Response {
  console.error(`[stripe] claim refused: ${reason}`, body.session_id.slice(0, 12), discordIdHash("guild", body.guild_id));
  return response;
}

function orderNotFound(): Response {
  return fail(
    "We haven't received this payment yet — Stripe usually confirms within a minute. Wait a little and try again.",
    404,
    "ORDER_NOT_FOUND",
  );
}

/**
 * May this person activate a plan on this server? Returns the refusal,
 * or null when they may. `provenAtCheckout` means an admin already
 * picked this server before paying: the buyer then needs no session and
 * a Discord outage does not block them, but someone Discord says is not
 * an admin is still refused.
 */
async function checkClaimer(body: ClaimBody, provenAtCheckout: boolean): Promise<Response | null> {
  const discord = await import("@/lib/discord");
  const claimantId = await discord.getSessionDiscordUserId();
  if (!claimantId) {
    if (provenAtCheckout) return null;
    return logged("no linked Discord", body, fail(
      "Sign in to Spiral ID with the account linked to your Discord first — we check that you're an admin of this server. To link it, run /verify in your server. Can't do that? Email support@spiralid.com with your receipt.",
      403,
      "DISCORD_LINK_REQUIRED",
    ));
  }
  const status = await discord
    .getGuildAdminStatus(body.guild_id, claimantId)
    .catch(() => ({ ok: false as const, reason: "discord-error" as const }));
  if (status.ok) {
    if (status.isAdmin) return null;
  } else if (status.reason === "guild-not-found") {
    return logged("bot not in server", body, fail(
      "The Spiral ID bot isn't in that server. Add the bot to the server, then claim again.",
      403,
      "GUILD_NOT_FOUND",
    ));
  } else if (status.reason !== "not-a-member") {
    if (provenAtCheckout) return null;
    return logged("admin check unavailable", body, fail(
      "We can't reach Discord right now to check that you're an admin of this server. Your payment is safe — try again in a few minutes.",
      503,
      "DISCORD_UNAVAILABLE",
    ));
  }
  return logged("not an admin", body, fail(
    "That Discord account isn't an admin of this server. Sign in with the admin account, or email support@spiralid.com.",
    403,
    "NOT_AN_ADMIN",
  ));
}
