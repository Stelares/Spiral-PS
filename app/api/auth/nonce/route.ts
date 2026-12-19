import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { signInMessage } from "@/lib/auth-message";
import { encryptField } from "@/lib/crypto";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid wallet address").transform((a) => a.toLowerCase()),
});


/** Issues a one-time sign-in nonce (10 minute TTL) for a wallet address. */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "nonce"), 20, 60_000))) return fail("Too many requests", 429, "RATE_LIMITED");
    const { address } = bodySchema.parse(await readJson(request));
    if (!(await rateLimit(`nonce-address:${address}`, 10, 60_000))) return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    const nonce = randomBytes(16).toString("hex");
    await db.query(
      `INSERT INTO v2_users (address, nonce, nonce_created_at) VALUES ($1, $2, now())
       ON CONFLICT (address) DO UPDATE SET nonce = $2, nonce_created_at = now(), updated_at = now()`,
      [address, encryptField(nonce)],
    );
    return ok({ address, nonce, message: signInMessage(address, nonce) });
  } catch (error) { return handleError(error); }
}
