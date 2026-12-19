import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";
import { passPath } from "@/lib/pass";
import { getSession } from "@/lib/session";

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
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "pass-update"), 30, 60_000))) return fail("Too many requests", 429, "RATE_LIMITED");
    const session = await getSession();
    if (!session) return fail("Not authenticated", 401, "UNAUTHENTICATED");
    const body = bodySchema.parse(await readJson(request));
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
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
