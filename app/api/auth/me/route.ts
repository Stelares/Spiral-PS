import { RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, ok, rateLimitInfo, rateLimited } from "@/lib/http";
import { getPassForAddress, maskAddress, passPath } from "@/lib/pass";
import { getSession, rotateSessionIfDue } from "@/lib/session";
import { getVerificationStateForSession, sessionVerificationFields } from "@/lib/verification";
import { listLinkedAccounts } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

/**
 * Lightweight session state for the site header. Returns only the masked
 * wallet and pass link — never the full address, and no score RPC reads.
 *
 * Slice A: identity sessions also report identityId, methods and the
 * linked providers (masked display only). The wallet-only shape is
 * unchanged: { maskedWallet, passPath, isVerified }.
 *
 * P1: `isVerified` is the legacy wallet score seal (activity >= 50),
 * kept for compatibility. The honest seal is `verification`
 * (lib/verification.ts), read fresh from the DB — the session JWT
 * carries no verification snapshot, and this route never trusts one.
 */
export async function GET(request: Request) {
  // Stage 2: generous per-IP bound on a session-gated read (the
  // header calls this on every page load; 120/min is far above that).
  const ipRate = await rateLimitInfo(clientKey(request, "auth-me"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const session = await getSession().catch(() => null);
  if (!session) return ok({ session: null });
  // P1-3 (2026-12-28): rotation is enforced here too, not only on
  // GET /api/auth/session. The header calls this route on every page
  // load, so a session older than the 7-day rotation interval is
  // exchanged on the user's next visit anywhere on the site — a
  // stolen cookie is useful for at most the rotation interval, not
  // the full 30 days. Best-effort on this read path: a rotation
  // failure never blocks the response (fail-closed lives in
  // getSession + logout/revoke-all).
  await rotateSessionIfDue(request.headers.get("host")).catch(() => null);
  const pass = session.address
    ? await getPassForAddress(session.address).catch(() => null)
    : null;
  const verification = await getVerificationStateForSession(session).catch(() => null);
  const base = {
    maskedWallet: maskAddress(session.address),
    passPath: pass ? passPath(pass) : null,
    isVerified: pass?.isVerified ?? false,
    ...(verification ? { verification: sessionVerificationFields(verification) } : {}),
  };
  if (!session.identityId) return ok({ session: base });
  const linked = await listLinkedAccounts(session.identityId).catch(() => []);
  return ok({
    session: {
      ...base,
      identityId: session.identityId,
      methods: session.methods ?? [],
      linked: linked.map((account) => ({
        provider: account.provider,
        display: account.display,
      })),
    },
  });
}
