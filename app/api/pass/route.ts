import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_30_PER_MIN, readJson } from "@/lib/http";
import { passPath } from "@/lib/pass";
import { getSession } from "@/lib/session";
import { isShortCodeOfAnotherPass } from "@/lib/short-code";

export const dynamic = "force-dynamic";

const RESERVED_HANDLES = new Set([
  "about", "access", "api", "dashboard", "demo", "docs", "favicon.ico", "id",
  "pass", "privacy", "spiral-id", "terms", "token", "verify", "admin", "spiral", "trust", "legal", "support", "security",
]);

const bodySchema = z.object({
  public: z.boolean().optional(),
  handle: z
    .string()
    .regex(/^[a-z0-9_]{3,24}$/, "Handle must be 3-24 lowercase letters, numbers or underscores")
    .refine((h) => !RESERVED_HANDLES.has(h), "That handle is reserved")
    .nullable()
    .optional(),
});

/** Updates the signed-in owner's Spiral Pass: visibility and/or handle. */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "pass-update", limit: RATE_LIMIT_30_PER_MIN });
    if (guard) return guard;
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    const body = bodySchema.parse(await readJson(request));
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    // A name must not equal another pass's short code. An owner who
    // already has such a name keeps it.
    if (body.handle && (await isShortCodeOfAnotherPass(db, body.handle, session.address))) {
      const { rows: current } = await db.query("SELECT 1 FROM v2_passes WHERE address = $1 AND handle = $2", [session.address, body.handle]);
      if (!current.length) return fail("That handle is already taken", 409, "CONFLICT");
    }
    const { rows } = await db.query<{ id: string; handle: string | null; short_code: string | null; is_public: boolean }>(
      `UPDATE v2_passes
       SET is_public = COALESCE($2, is_public),
           handle = CASE WHEN $3 THEN $4 ELSE handle END,
           updated_at = now()
       WHERE address = $1
       RETURNING id, handle, short_code, is_public`,
      [session.address, body.public ?? null, body.handle !== undefined, body.handle ?? null],
    );
    if (!rows[0]) return fail("Spiral Pass not found — verify first", 404, "NOT_FOUND");
    const p = rows[0];
    return ok({ id: p.id, handle: p.handle, shortCode: p.short_code, isPublic: p.is_public, path: passPath({ id: p.id, handle: p.handle, shortCode: p.short_code }) });
  } catch (error) { return handleError(error); }
}
