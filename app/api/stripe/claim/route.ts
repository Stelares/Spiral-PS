import { z } from "zod";
import { decryptField, discordIdHash, hashesEqual, sha256Hex } from "@/lib/crypto";
import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_WINDOW_1M_MS, fail, guardIpLimit, guardOrigin, handleError, ok, rateLimit, readJson } from "@/lib/http";
import { isPlanId, setGuildPlan } from "@/lib/plans";
import { CAMPAIGN_DURATION_DAYS, tryClaimOrder } from "@/lib/stripe";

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
 * Discord server ID + the email used at checkout. The order must
 * already exist (recorded by the Stripe webhook) and the email must
 * match the one Stripe recorded — that is the proof of purchase, since
 * the session id alone is guessable only with the receipt. Campaign
 * runs CAMPAIGN_DURATION_DAYS from the payment date.
 *
 * P1-6 hardening (audit 2026-12-18):
 * - If the checkout carried a guild binding (signed guild token in
 *   `client_reference_id`, minted by /api/stripe/guild-check after a
 *   server-side admin check), the claim MUST be for that same guild
 *   — a receipt holder cannot redirect the plan to their own
 *   server — and a claimer who presents a linked Discord identity
 *   must be an admin of that guild. Without a binding, session_id +
 *   email remains the proof. The binding is immutable: the atomic
 *   claim in lib/stripe.ts (tryClaimOrder) is what enforces it.
 * - Claims are rate-limited per IP and per checkout session.
 * - Every claim attempt is logged (session id prefix only, never
 *   the full id or email) so a hijacked claim is visible.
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
    const { rows } = await db.query<{
      plan: string;
      customer_email: string | null;
      guild_id: string | null;
      claimed_at: Date | null;
      created_at: Date;
    }>(
      "SELECT plan, customer_email, guild_id, claimed_at, created_at FROM v2_stripe_orders WHERE session_id = $1",
      [body.session_id],
    );
    const order = rows[0];
    if (!order) {
      return fail(
        "We haven't received this payment yet — Stripe usually confirms within a minute. Wait a little and try again.",
        404,
        "ORDER_NOT_FOUND",
      );
    }
    if (!isPlanId(order.plan) || order.plan === "free") {
      return fail("This order is not a paid plan", 400, "NOT_A_PAID_PLAN");
    }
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
      !order.customer_email ||
      !hashesEqual(
        sha256Hex(decryptField(order.customer_email).toLowerCase()),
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
    // P1-6: when the webhook already bound this order to a guild
    // (signed guild token at checkout), the claim must match it.
    // guild_id is ciphertext at rest (audit 2026-12-26 §2.6 item 6);
    // decryptField passes legacy plaintext rows through.
    const orderGuildId = order.guild_id ? decryptField(order.guild_id) : null;
    if (orderGuildId && orderGuildId !== body.guild_id) {
      console.error("[stripe] claim guild mismatch", body.session_id.slice(0, 12), discordIdHash("guild", body.guild_id));
      return fail(
        "This payment was made for a different server. Email support@spiralid.com to move it.",
        409,
        "GUILD_MISMATCH",
      );
    }
    if (order.claimed_at && orderGuildId && orderGuildId !== body.guild_id) {
      return fail(
        "This payment is already active on another server. Email support@spiralid.com to move it.",
        409,
        "ALREADY_CLAIMED",
      );
    }
    // Guild_id decision (2026-12-18): re-validate at claim time
    // when the claimer presents a linked Discord identity. The
    // binding itself was already validated at checkout (signed
    // token) and is immutable — tryClaimOrder below is what enforces
    // that — so this check only asks whether the person claiming is
    // an admin of the bound guild. Anonymous claimers (no session,
    // no linked Discord account) keep the legacy receipt proof
    // (session_id + email): the claim cannot move the plan to
    // another guild either way. A Discord outage never strands a
    // paid buyer: an unreadable admin status logs and allows the
    // claim, because the receipt + the checkout-time validation
    // already passed. A claimer who is provably not an admin (or
    // not a member, or the bot has left the guild) is refused with
    // the fix in the message.
    if (order.guild_id) {
      const discord = await import("@/lib/discord");
      const claimantId = await discord.getSessionDiscordUserId();
      if (claimantId) {
        const status = await discord
          .getGuildAdminStatus(order.guild_id, claimantId)
          .catch(() => null);
        if (status && !status.ok && status.reason === "guild-not-found") {
          return fail(
            "The Spiral ID bot isn't in that server anymore. Add the bot back to the server, then claim again.",
            403,
            "GUILD_NOT_FOUND",
          );
        }
        // Provably not an admin (or not a member at all) -> refuse.
        // Unreadable for any other reason (bot token missing,
        // Discord down) -> log and allow: the receipt + the
        // checkout-time validation already passed, and an outage
        // must not strand a paid buyer.
        if (status && ((!status.ok && status.reason === "not-a-member") || (status.ok && !status.isAdmin))) {
          console.error("[stripe] claim by non-admin", body.session_id.slice(0, 12), discordIdHash("guild", body.guild_id));
          return fail(
            "That Discord account isn't an admin of this server. Sign in with the admin account, or email support@spiralid.com.",
            403,
            "NOT_AN_ADMIN",
          );
        }
        if (!status || (!status.ok && status.reason !== "not-a-member" && status.reason !== "guild-not-found")) {
          console.error("[stripe] claim admin check unavailable", body.session_id.slice(0, 12), discordIdHash("guild", body.guild_id));
        }
      }
    }
    const endsAt =
      order.plan === "campaign"
        ? new Date(
            new Date(order.created_at).getTime() +
              CAMPAIGN_DURATION_DAYS * 24 * 60 * 60 * 1000,
          )
        : null;
    // Stage 6: claim atomically. The pre-checks above can race — two
    // claims for different guilds could both pass them and the second
    // UPDATE would steal the plan. tryClaimOrder is a single guarded
    // UPDATE: it only wins when the order is unclaimed or already
    // claimed to this guild. It runs BEFORE setGuildPlan on purpose:
    // if setGuildPlan then throws, the order stays claimed to this
    // guild and a re-claim retries the plan assignment instead of
    // failing as "already claimed elsewhere".
    const outcome = await tryClaimOrder(db, body.session_id, body.guild_id);
    if (outcome === "already-claimed") {
      return fail(
        "This payment is already active on another server. Email support@spiralid.com to move it.",
        409,
        "ALREADY_CLAIMED",
      );
    }
    if (outcome === "not-found") {
      return fail(
        "We haven't received this payment yet — Stripe usually confirms within a minute. Wait a little and try again.",
        404,
        "ORDER_NOT_FOUND",
      );
    }
    await setGuildPlan(body.guild_id, order.plan, endsAt);
    console.log("[stripe] claim succeeded", body.session_id.slice(0, 12), order.plan, discordIdHash("guild", body.guild_id));
    return ok({
      plan: order.plan,
      guildId: body.guild_id,
      endsAt: endsAt ? endsAt.toISOString() : null,
    });
  } catch (error) {
    return handleError(error);
  }
}
