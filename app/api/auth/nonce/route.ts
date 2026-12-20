import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { addressSchema } from "@/lib/address";
import { signInMessage } from "@/lib/auth-message";
import { encryptField } from "@/lib/crypto";
import {
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  fail,
  guardedRoute,
  handleError,
  ok,
  rateLimit,
  readJson,
} from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  address: addressSchema,
});


/** Issues a one-time sign-in nonce (10 minute TTL) for a wallet address. */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "nonce", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const { address } = bodySchema.parse(await readJson(request));
    if (!(await rateLimit(`nonce-address:${address}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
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
