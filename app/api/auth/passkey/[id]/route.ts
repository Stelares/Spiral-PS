import { deletePasskey, ensurePasskeySchema, hasDatabase, PasskeyError } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_10_PER_MIN } from "@/lib/http";
import { passkeyOwnerKeys } from "@/lib/passkey-routes";
import { requireRecentSignIn } from "@/lib/recent-sign-in";
import { endOtherSessions, getSession } from "@/lib/session";
import { getLinkedWalletAddress, listLinkedAccounts } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-delete", limit: RATE_LIMIT_10_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const { id } = await params;
    // `id` is the masked id from GET /api/auth/passkey/list — the
    // full credential id never reaches the client (P2-9), and the
    // server resolves the mask back to the stored row.
    const maskedId = decodeURIComponent(id);
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const refused = await requireRecentSignIn(session);
    if (refused) return refused;
    // OBS-C1: same identity-key reconciliation as the list route.
    const keys = passkeyOwnerKeys(session);
    for (const [index, key] of keys.entries()) {
      try {
        const deleted = await deletePasskey(key, maskedId);
        const { identityId } = session;
        const ended = await endOtherSessions(
          session,
          {
            address: session.address,
            methods: identityId
              ? [...new Set((await listLinkedAccounts(identityId).catch(() => [])).map((account) => account.provider))]
              : ["wallet"],
          },
          [identityId ? await getLinkedWalletAddress(identityId).catch(() => null) : null],
          new URL(request.url).host,
        );
        if (!ended) {
          return fail(
            "Removed, but your other sessions could not be ended. Sign out everywhere to end them.",
            503,
            "REVOKE_UNAVAILABLE",
          );
        }
        return ok(deleted);
      } catch (error) {
        const tryNext = error instanceof PasskeyError && error.code === "NOT_FOUND" && index < keys.length - 1;
        if (!tryNext) throw error;
      }
    }
    return fail("Passkey not found", 404, "NOT_FOUND");
  } catch (error) {
    if (error instanceof PasskeyError) {
      const status =
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "NOT_OWNER"
            ? 403
            : error.code === "LAST_LOGIN_METHOD" || error.code === "AMBIGUOUS_ID"
              ? 409
              : 400;
      return fail(error.message, status, error.code);
    }
    return handleError(error);
  }
}
