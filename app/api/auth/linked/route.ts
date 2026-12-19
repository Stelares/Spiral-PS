import { clientKey, fail, ok, rateLimitInfo, rateLimited, sameOrigin } from "@/lib/http";
import { getSession, createIdentitySession } from "@/lib/session";
import { isIdentityProvider, listLinkedAccounts, unlinkProvider } from "@/lib/auth-identity";
import { revokeVerification } from "@/lib/verification";

export const dynamic = "force-dynamic";

/**
 * Slice A — the authenticated identity's linked login methods.
 * Masked display only; no raw emails, subjects or subject hashes
 * ever leave the server.
 */
export async function GET(request: Request) {
  // Stage 2: generous per-IP bound on a session-gated read.
  const ipRate = await rateLimitInfo(clientKey(request, "auth-linked"), 120, 60_000);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const session = await getSession().catch(() => null);
  if (!session?.identityId) return ok({ session: null });
  const linked = await listLinkedAccounts(session.identityId).catch(() => []);
  return ok({
    identityId: session.identityId,
    linked: linked.map((account) => ({
      provider: account.provider,
      display: account.display,
      createdAt: account.createdAt,
    })),
  });
}

/**
 * Slice D — DELETE /api/auth/linked?provider=google unlinks that
 * login method. Refuses the last login method (slice A guard), so an
 * identity can never be left with no way back in.
 *
 * P1: unlinking the wallet revokes the wallet verification evidence
 * (the seal is recomputed everywhere from the fresh state, and
 * credential minting + ZK commitments refuse a revoked identity
 * until it re-verifies). The session is re-issued without the
 * wallet address so the dashboard stops showing a wallet that is
 * no longer linked.
 */
export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
  // Stage 2: unlinking is state-changing; bound per IP as well as by session.
  const ipRate = await rateLimitInfo(clientKey(request, "auth-linked-delete"), 20, 60_000);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const session = await getSession().catch(() => null);
  if (!session?.identityId) return fail("Not signed in as an identity", 401, "NOT_SIGNED_IN");
  const provider = new URL(request.url).searchParams.get("provider");
  if (!isIdentityProvider(provider)) return fail("Unknown provider", 400, "UNKNOWN_PROVIDER");
  try {
    const removed = await unlinkProvider(session.identityId, provider);
    if (!removed) return fail("That login method is not linked", 404, "NOT_LINKED");
    if (provider === "wallet") {
      await revokeVerification(session.identityId, "wallet", "wallet-unlinked").catch(() => null);
      const remaining = await listLinkedAccounts(session.identityId).catch(() => []);
      await createIdentitySession(
        session.identityId,
        { address: null, methods: remaining.map((account) => account.provider) },
        new URL(request.url).host,
      ).catch(() => null);
    }
    return ok({ unlinked: provider });
  } catch (error) {
    if ((error as { code?: string }).code === "LAST_LOGIN_METHOD") {
      return fail("Cannot unlink the last login method", 400, "LAST_LOGIN_METHOD");
    }
    throw error;
  }
}
