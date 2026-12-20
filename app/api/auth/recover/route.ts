import { z } from "zod";
import { RATE_LIMIT_5_PER_MIN, RATE_LIMIT_20_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, fail, guardIpLimit, guardOrigin, handleError, ok, rateLimit, readJson } from "@/lib/http";
import { createIdentitySession } from "@/lib/session";
import { verifyRecoveryCode } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  identityId: z.string().min(1, "Identity id is required"),
  code: z.string().min(1, "Recovery code is required"),
});

/**
 * Slice A — sign in with a single-use recovery code.
 * 5 attempts/min per identity. A valid code is consumed (marked used)
 * and a fresh identity session is minted. The session records the
 * method as 'recovery' and carries no verification claim: a recovery
 * code proves account ownership, never humanity.
 */
export async function POST(request: Request) {
  try {
    const origin = guardOrigin(request);
    if (origin) return origin;
    const { identityId, code } = bodySchema.parse(await readJson(request));
    // Stage 1: the per-identity limit alone is bypassable by
    // rotating identityId (attacker-controlled string). The per-IP
    // limit bounds total guessing from one network; 20/min still
    // leaves room for a real user mistyping a code.
    const limited = await guardIpLimit(request, "recover-ip", RATE_LIMIT_20_PER_MIN, { withHeaders: true });
    if (limited) return limited;
    if (!(await rateLimit(`recover:${identityId}`, RATE_LIMIT_5_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many attempts. Try again in a minute.", 429, "RATE_LIMITED");
    }
    const valid = await verifyRecoveryCode(identityId, code);
    if (!valid) return fail("Invalid recovery code", 401, "INVALID_RECOVERY_CODE");
    await createIdentitySession(
      identityId,
      { address: null, methods: ["recovery"] },
      new URL(request.url).host,
    );
    return ok({ identityId });
  } catch (error) {
    return handleError(error);
  }
}
