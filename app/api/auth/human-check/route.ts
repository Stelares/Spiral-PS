import { z } from "zod";
import { getDb } from "@/lib/db";
import {
  RATE_LIMIT_120_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1D_MS,
  RATE_LIMIT_WINDOW_1H_MS,
  fail,
  guardIpLimit,
  guardedRoute,
  handleError,
  ok,
  rateLimit,
  readJson,
} from "@/lib/http";
import { getSession } from "@/lib/session";
import {
  claimHumanCheckToken,
  consumeHumanCheckNonce,
  getCurrentHumanCheck,
  hashTurnstileToken,
  humanCheckExpiresAt,
  isHumanCheckTokenReplay,
  issueHumanCheckNonce,
  recordVerification,
  recomputeIdentityVerification,
} from "@/lib/verification";
import {
  HUMAN_CHECK_ACTION,
  HUMAN_CHECK_IDENTITY_DAY_LIMIT,
  HUMAN_CHECK_IDENTITY_HOUR_LIMIT,
  isHumanCheckConfigured,
  turnstileSiteKey,
  verifyTurnstileToken,
} from "@/lib/turnstile";
import { logAbuse, recordAbuseStrike, validFingerprint } from "@/lib/abuse";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  turnstileToken: z.string().min(1, "Missing Turnstile token").max(2048),
  /** Server-issued single-use nonce from GET (optional in the body,
   *  but the client always sends it; when present it must be valid). */
  nonce: z.string().min(1).max(128).optional(),
  /** Optional client-side browser fingerprint hash (64-hex SHA-256,
   *  see lib/fingerprint.ts) — a velocity signal only, never an
   *  identity. Anything else is ignored, never stored. */
  fingerprint: z.string().optional(),
});

/**
 * GET — human-check availability for the /verify flow. Public: the
 * widget needs the site key before the user signs in. When the caller
 * already has an identity session and the check is configured, a
 * fresh single-use nonce is issued for the widget attempt.
 */
export async function GET(request: Request) {
  try {
    // Area 5: 120/min per IP. The unauthenticated branch is cheap
    // (site key only), but the signed-in branch issues a single-use
    // nonce — a DB write per call — so an unbounded GET was an
    // unbounded nonce-table write vector for any session holder.
    const limited = await guardIpLimit(request, "human-check-get", RATE_LIMIT_120_PER_MIN, { withHeaders: true });
    if (limited) return limited;
    const configured = isHumanCheckConfigured();
    if (!configured) return ok({ configured: false, siteKey: null, nonce: null });
    const session = await getSession().catch(() => null);
    if (!session?.identityId) {
      return ok({ configured: true, siteKey: turnstileSiteKey(), nonce: null });
    }
    const db = getDb();
    if (!db) return ok({ configured: true, siteKey: turnstileSiteKey(), nonce: null });
    const nonce = await issueHumanCheckNonce(session.identityId).catch(() => null);
    return ok({ configured: true, siteKey: turnstileSiteKey(), nonce });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * POST /api/auth/human-check — server-verified antibot human check.
 *
 * Requires an authenticated identity session. The Turnstile token is
 * verified with Cloudflare server-side (secret key, never in client
 * code), checked for hostname/action/age, and single-use via a stored
 * token hash. On success a `v2_verifications` row is written
 * (method 'antibot', provider 'turnstile', 30-day expiry). The
 * response returns the verification state, never the vendor's raw
 * assessment.
 *
 * Fail closed: no keys → 503 HUMAN_CHECK_UNAVAILABLE; vendor down →
 * 503; no database → 503 (a token that cannot be recorded single-use
 * cannot be accepted). Existing unexpired checks are untouched and
 * never auto-extended.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "human-check", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const session = await getSession().catch(() => null);
    if (!session?.identityId) {
      return fail(
        "Sign in first to take the human check. A wallet-only session needs an identity — sign in with Google or a passkey, or link this wallet to your account.",
        401,
        "IDENTITY_REQUIRED",
      );
    }
    const identityId = session.identityId;
    if (!isHumanCheckConfigured()) {
      return fail(
        "Human check isn't configured yet. Verify with a wallet instead.",
        503,
        "HUMAN_CHECK_UNAVAILABLE",
      );
    }
    if (!(await rateLimit(`human-check-identity-hour:${identityId}`, HUMAN_CHECK_IDENTITY_HOUR_LIMIT, RATE_LIMIT_WINDOW_1H_MS))) {
      return fail("Too many human-check attempts this hour. Try again later.", 429, "RATE_LIMITED");
    }
    if (!(await rateLimit(`human-check-identity-day:${identityId}`, HUMAN_CHECK_IDENTITY_DAY_LIMIT, RATE_LIMIT_WINDOW_1D_MS))) {
      return fail("Too many human-check attempts today. Try again tomorrow.", 429, "RATE_LIMITED");
    }
    const { turnstileToken, nonce, fingerprint } = bodySchema.parse(await readJson(request));
    const fp = validFingerprint(fingerprint);
    if (fp && !(await rateLimit(`human-check-fp-hour:${fp}`, HUMAN_CHECK_IDENTITY_HOUR_LIMIT, RATE_LIMIT_WINDOW_1H_MS))) {
      return fail("Too many human-check attempts from this browser in the last hour.", 429, "RATE_LIMITED");
    }
    const db = getDb();
    if (!db) return fail("Human check is temporarily unavailable. Try again later.", 503, "DB_UNAVAILABLE");

    // Server-issued nonce, when the client sent one: single-use,
    // 10-minute TTL, bound to this identity.
    if (nonce && !(await consumeHumanCheckNonce(identityId, nonce))) {
      return fail("This human-check attempt expired. Start a new one.", 400, "NONCE_EXPIRED");
    }

    // Replay first (cheap, no vendor call): a token hash already seen
    // is a replay — 409 + abuse strike, never a second pass.
    const tokenHash = hashTurnstileToken(turnstileToken);
    if (await isHumanCheckTokenReplay(tokenHash)) {
      logAbuse("human-check-replay", request, "turnstile token replay");
      const overThreshold = await recordAbuseStrike(request, "human-check");
      return fail(
        "This challenge was already used. Start a new human check.",
        409,
        overThreshold ? "RATE_LIMITED" : "TOKEN_REPLAYED",
      );
    }

    const result = await verifyTurnstileToken(turnstileToken);
    if (!result.ok) {
      if (result.error === "vendor-error") {
        // Vendor down/timeout: fail closed for NEW checks. Existing
        // unexpired checks keep working until expiry (the caller
        // reads them from GET /api/auth/me state, not from here).
        return fail(
          "The human check is temporarily unavailable. Try again in a little while, or verify with a wallet instead.",
          503,
          "HUMAN_CHECK_VENDOR_UNAVAILABLE",
        );
      }
      const message =
        result.error === "wrong-hostname"
          ? "This challenge was not issued for Spiral ID."
          : result.error === "expired-token"
            ? "This challenge expired. Start a new human check."
            : "This challenge could not be verified. Start a new human check.";
      return fail(message, 400, "INVALID_HUMAN_CHECK_TOKEN");
    }

    // Claim the token hash first: a concurrent replay loses the race
    // here and is answered 409, not a second pass.
    if (!(await claimHumanCheckToken(tokenHash, identityId))) {
      logAbuse("human-check-replay", request, "turnstile token replay (race)");
      await recordAbuseStrike(request, "human-check");
      return fail("This challenge was already used. Start a new human check.", 409, "TOKEN_REPLAYED");
    }

    const expiresAt = humanCheckExpiresAt(new Date());
    const row = await recordVerification(identityId, {
      method: "antibot",
      provider: "turnstile",
      // Minimal evidence: the hostname the token was issued for.
      // No raw token, no IP, no user-agent, no vendor assessment.
      evidence: { hostname: result.hostname },
      expiresAt,
    });
    // Refresh the cached verification columns on the identity (the
    // fresh state is always read from the source rows; this is only
    // the fast-read cache).
    await recomputeIdentityVerification(identityId).catch(() => null);
    const state = await getCurrentHumanCheck(identityId);
    return ok({
      verification: {
        method: "antibot" as const,
        provider: "turnstile" as const,
        humanCheckPassed: state.humanCheckPassed,
        passedAt: row.passedAt,
        expiresAt: row.expiresAt,
      },
      // Human-check action for the widget (kept in sync with the
      // server-side check so a client typo cannot drift silently).
      action: HUMAN_CHECK_ACTION,
    });
  } catch (error) {
    return handleError(error);
  }
}
