import { deletePasskey, ensurePasskeySchema, hasDatabase, PasskeyError } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_10_PER_MIN } from "@/lib/http";
import { getSession } from "@/lib/session";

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
    // OBS-C1: same identity-key reconciliation as register — the
    // passkey was stored under `identity_…`, not the session
    // address ("" for identity sessions).
    const result = await deletePasskey(session.identityId ?? session.address, maskedId);
    return ok(result);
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
