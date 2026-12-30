import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { addressSchema } from "@/lib/address";
import { signInMessage, signInMessageTimes } from "@/lib/auth-message";
import { issueSignInNonce } from "@/lib/sign-in-nonce";
import {
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  clientIp,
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


/**
 * Issues a one-time sign-in nonce (10 minute TTL) for a wallet address.
 *
 * Unauthenticated, so it only adds a row to the nonce table
 * (lib/sign-in-nonce.ts) and every limit is per caller: requests from
 * one place never use up the wallet owner's allowance.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "nonce", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const { address } = bodySchema.parse(await readJson(request));
    const ip = clientIp(request);
    if (!(await rateLimit(`nonce-address:${address}:${ip}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    const { nonce, issuedAt } = await issueSignInNonce(db, address, ip);
    return ok({ address, nonce, message: signInMessage(address, nonce, signInMessageTimes(issuedAt)) });
  } catch (error) { return handleError(error); }
}
