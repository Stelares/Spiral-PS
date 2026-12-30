import { z } from "zod";
import { RATE_LIMIT_5_PER_MIN, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, fail, guardIpLimit, guardOrigin, handleError, ok, rateLimit, readJson } from "@/lib/http";
import { createIdentitySession } from "@/lib/session";
import { consumeRecoveryCode, getLinkedWalletAddress, verifyRecoveryCode } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  identityId: z.string().min(1).max(128).optional(),
  code: z.string().min(1, "Recovery code is required").max(128),
});

/**
 * Slice A — sign in with a single-use recovery code.
 * The code alone is enough: it is 128 random bits and people never see
 * their identity id. When a caller does send identityId, the code must
 * belong to it (5 attempts/min per identity). A valid code is consumed
 * (marked used) and a fresh identity session is minted, with the linked
 * wallet restored like any other wallet-free sign-in. The session records the
 * method as 'recovery' and carries no verification claim: a recovery
 * code proves account ownership, never humanity.
 */
export async function POST(request: Request) {
  try {
    const origin = guardOrigin(request);
    if (origin) return origin;
    const { identityId: requestedId, code } = bodySchema.parse(await readJson(request));
    // The per-IP limit bounds total guessing from one network; 10/min
    // still leaves room for a real user mistyping a code.
    const limited = await guardIpLimit(request, "recover-ip", RATE_LIMIT_10_PER_MIN, { withHeaders: true });
    if (limited) return limited;
    if (requestedId && !(await rateLimit(`recover:${requestedId}`, RATE_LIMIT_5_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many attempts. Try again in a minute.", 429, "RATE_LIMITED");
    }
    const identityId = requestedId
      ? (await verifyRecoveryCode(requestedId, code)) ? requestedId : null
      : await consumeRecoveryCode(code);
    if (!identityId) return fail("Invalid recovery code", 401, "INVALID_RECOVERY_CODE");
    await createIdentitySession(
      identityId,
      {
        address: await getLinkedWalletAddress(identityId).catch(() => null),
        methods: ["recovery"],
        signedInAt: Date.now(),
      },
      new URL(request.url).host,
    );
    return ok({ identityId });
  } catch (error) {
    return handleError(error);
  }
}
