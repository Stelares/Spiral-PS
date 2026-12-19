import { z } from "zod";
import { clientKey, fail, handleError, ok, rateLimit, rateLimitInfo, rateLimited, readJson, sameOrigin } from "@/lib/http";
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
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    const { identityId, code } = bodySchema.parse(await readJson(request));
    // Stage 1: the per-identity limit alone is bypassable by
    // rotating identityId (attacker-controlled string). The per-IP
    // limit bounds total guessing from one network; 20/min still
    // leaves room for a real user mistyping a code.
    const ipRate = await rateLimitInfo(clientKey(request, "recover-ip"), 20, 60_000);
    if (!ipRate.allowed) return rateLimited(ipRate);
    if (!(await rateLimit(`recover:${identityId}`, 5, 60_000))) {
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
