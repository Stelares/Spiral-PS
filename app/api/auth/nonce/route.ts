import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { addressSchema } from "@/lib/address";
import { signInMessage, signInMessageTimes } from "@/lib/auth-message";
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
    // P2-12: the EIP-4361 message is built from the stored creation
    // time (RETURNING), so the text rebuilt at verify time from the
    // same row is byte-identical — app-server "now" and DB now()
    // can differ by milliseconds, which would break the signature.
    const { rows } = await db.query<{ nonce_created_at: Date }>(
      `INSERT INTO v2_users (address, nonce, nonce_created_at) VALUES ($1, $2, now())
       ON CONFLICT (address) DO UPDATE SET nonce = $2, nonce_created_at = now(), updated_at = now()
       RETURNING nonce_created_at`,
      [address, encryptField(nonce)],
    );
    if (!rows[0]) throw new Error("Could not issue a nonce");
    const issuedAt = new Date(rows[0].nonce_created_at);
    return ok({ address, nonce, message: signInMessage(address, nonce, signInMessageTimes(issuedAt)) });
  } catch (error) { return handleError(error); }
}
