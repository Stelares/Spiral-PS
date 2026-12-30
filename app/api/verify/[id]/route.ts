import {
  API_KEY_RATE_LIMIT,
  PUBLIC_RATE_LIMIT,
  authenticateApiKey,
  presentedApiKey,
} from "@/lib/api-keys";
import { RATE_LIMIT_WINDOW_1M_MS, clientKey, fail, hasApiKey, ok, rateLimit, rateLimitHeaders, rateLimitInfo } from "@/lib/http";
import { logAbuse, recordAbuseStrike } from "@/lib/abuse";
import { getDb } from "@/lib/db";
import { getPass, getPassForAddress, nameLookup, passUrl } from "@/lib/pass";
import { humanityScore, scoreToPct } from "@/lib/score";
import {
  getVerificationStateForWalletAddress,
  publicVerificationFields,
} from "@/lib/verification";

export const dynamic = "force-dynamic";

// Stage 3: live score reads fan out to every RPC network (4s timeout
// each, in parallel) plus DB; give the function the same 30s budget
// the Discord/Stripe routes already use instead of the platform
// default, so a slow RPC cannot cut a verify short mid-flight.
export const maxDuration = 30;

interface Props { params: Promise<{ id: string }> }

/**
 * Public verification API for communities and platforms.
 * GET /api/verify/<passId|handle|shortCode> -> pass verification state
 * GET /api/verify/<0xWallet>                -> live humanity score
 * Only public passes are visible; private passes return 404. A wallet
 * lookup answers for any wallet, and adds the `verification` block only
 * when that wallet's pass is public: a private pass and no pass look
 * the same.
 *
 * `verifiedHuman` follows the new bar (lib/verification.ts, option A):
 * wallet linked + on-chain score >= 50 + a fresh human check passed +
 * wallet first-seen activity >= 90 days old — or the grandfathered
 * legacy seal for wallets first verified before the bar, while their
 * score is fresh. `isVerified` is the legacy wallet score seal
 * (activity >= 50) kept for compatibility. `verification.*` names
 * each piece of evidence explicitly so integrators can stop
 * over-reading `verifiedHuman`. `verification.basicVerified` is the
 * wallet-free level — authenticated account + fresh human check,
 * never Verified Human. A social pass is NEVER verifiedHuman and
 * NEVER basicVerified: Community Verified is a different, weaker
 * seal. Old wallet-only evidence maps to `walletLinked`, never to
 * `humanCheckPassed`: no silent reclassification.
 *
 * No database (degraded mode): fail-closed — `verifiedHuman` is
 * false and the `verification` block is omitted, never the legacy
 * score seal. A missing database must never upgrade a score-only
 * read into a Verified Human claim. The score itself is still a
 * live RPC read. The demo pass is the one exception: a labelled
 * fixture (`demo: true`, no wallet), it keeps its demo seal and
 * answers without a database.
 *
 * Score scale: the API exposes scores 0–100 (whole points) for
 * every branch — live wallets, real passes, social passes (0–40)
 * and the demo pass (92, matching the /@demo page). The internal
 * stored score is still 0–1 (lib/score.ts); the conversion to
 * points happens here, at the public boundary, so integrators
 * never see the 0–1 scale. v0.2.0 breaking change (2026-12-27):
 * real wallets and passes used to answer 0–1 while the demo
 * answered 0–100 — the inverted confusion is gone.
 *
 * Auth: optional API key via `Authorization: Bearer spiral_live_...` or
 * `x-api-key`. With a valid key the limit is 600 requests/minute per key
 * (and per IP); without a key it is 60/minute per IP. A presented but
 * invalid or revoked key returns 401.
 */
export async function GET(request: Request, { params }: Props) {
  const presented = presentedApiKey(request);
  let authenticated = false;
  if (presented) {
    // Bound key-guessing attempts per IP before any database lookup.
    // The bound must not sit below the documented keyed limit
    // (600/min): it runs on every keyed request, so a lower value
    // would cap legitimate keyed traffic instead of just guessing.
    // Guessing a 256-bit key is infeasible at any such bound; the
    // real protection is key entropy + the per-key limit + the
    // abuse-strike escalation on repeated bad keys below.
    if (!(await rateLimit(clientKey(request, "public-verify-auth"), API_KEY_RATE_LIMIT, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    if (hasApiKey(request)) {
      authenticated = true; // legacy platform key from env
    } else {
      const keyId = await authenticateApiKey(presented);
      if (!keyId) {
        // Stage 2: repeated bad keys from one IP escalate 401 -> 429
        // and emit a structured abuse log line for the monitor.
        if (await recordAbuseStrike(request, "api-key")) {
          logAbuse("api-key", request, "repeated invalid API keys");
          return fail("Too many requests", 429, "RATE_LIMITED");
        }
        return fail("Invalid or revoked API key", 401, "INVALID_API_KEY");
      }
      authenticated = true;
      if (!(await rateLimit(`public-verify-key:${keyId}`, API_KEY_RATE_LIMIT, RATE_LIMIT_WINDOW_1M_MS))) {
        return fail("Too many requests for this API key", 429, "RATE_LIMITED");
      }
    }
  }
  const ipLimit = authenticated ? API_KEY_RATE_LIMIT : PUBLIC_RATE_LIMIT;
  const ipRate = await rateLimitInfo(clientKey(request, "public-verify"), ipLimit, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) {
    return fail("Too many requests", 429, "RATE_LIMITED", rateLimitHeaders(ipRate));
  }
  const rateHeaders = {
    ...rateLimitHeaders(ipRate),
    // Short public cache: the score engine already caches a wallet
    // read for 60s, so a 15s CDN/browser cache cuts repeat lookups
    // without serving a stale seal for long. Private 404s stay uncached.
    "Cache-Control": "public, max-age=15, stale-while-revalidate=30",
  };
  const { id } = await params;
  // The public URL form is /api/verify/@handle (home + docs). getPass
  // reads the "@" itself; it is dropped here only for the address
  // check, so /api/verify/@0x… also reaches the wallet branch.
  const lookupId = nameLookup(id) ?? id;

  if (/^0x[a-fA-F0-9]{40}$/.test(lookupId)) {
    const { score, isVerified } = await humanityScore(lookupId.toLowerCase());
    const state = getDb()
      ? await getVerificationStateForWalletAddress(lookupId.toLowerCase()).catch(() => null)
      : null;
    const isPublic = state ? (await getPassForAddress(lookupId.toLowerCase()))?.isPublic === true : false;
    return ok({
      address: lookupId.toLowerCase(),
      // Public scale is 0–100 (whole points); the internal score
      // from humanityScore is 0–1 — converted at this boundary.
      score: scoreToPct(score),
      isVerified,
      // New bar; no-DB (or failed state read) is fail-closed: false,
      // never the legacy score seal (see header).
      verifiedHuman: state ? state.verifiedHuman : false,
      ...(state && isPublic ? { verification: publicVerificationFields(state) } : {}),
    }, 200, rateHeaders);
  }

  const pass = await getPass(id).catch(() => null);
  if (!pass || (!pass.isPublic && !pass.demo)) return fail("Spiral Pass not found", 404, "NOT_FOUND");
  if (pass.method === "social") {
    return ok({
      id: pass.id,
      handle: pass.handle,
      ...(pass.demo ? { demo: true } : {}),
      shortCode: pass.shortCode,
      // Social points are 0–40 on the 0–100 scale (0.40 stored).
      score: scoreToPct(pass.score),
      isVerified: pass.isVerified,
      // A social pass is NEVER verifiedHuman: Community Verified (max
      // 40) is a different, weaker seal. Integrators must check
      // `verifiedHuman`, not the raw score, for the strong proof.
      verifiedHuman: false,
      verification: {
        accountVerified: false,
        walletLinked: false,
        humanCheckPassed: false,
        humanCheckExpiresAt: null,
        // A social pass holds no authenticated web account and no
        // antibot human check — Community Verified is its own seal.
        basicVerified: false,
        communityVerified: pass.socialSealed ?? false,
      },
      method: "social",
      communityVerified: pass.socialSealed ?? false,
      wallet: pass.maskedWallet,
      memberSince: pass.createdAt,
      passUrl: passUrl(pass),
    }, 200, rateHeaders);
  }
  const state = pass.ownerAddress && getDb()
    ? await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null)
    : null;
  return ok({
    id: pass.id,
    handle: pass.handle,
    ...(pass.demo ? { demo: true } : {}),
    shortCode: pass.shortCode,
    // Public scale is 0–100 for every pass, demo included (92).
    score: scoreToPct(pass.score),
    isVerified: pass.isVerified,
    // New bar; no-DB (or failed state read) is fail-closed: false,
    // never the legacy score seal. The demo pass is a labelled
    // fixture and keeps its demo seal without a database.
    verifiedHuman: pass.demo ? pass.isVerified : state ? state.verifiedHuman : false,
    ...(state ? { verification: publicVerificationFields(state) } : {}),
    method: pass.method ?? "wallet",
    wallet: pass.maskedWallet,
    memberSince: pass.createdAt,
    passUrl: passUrl(pass),
  }, 200, rateHeaders);
}
