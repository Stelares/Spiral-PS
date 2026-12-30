import { getAccountStatus } from "@/lib/account-status";
import { RATE_LIMIT_120_PER_MIN, fail, guardIpLimit, handleError, ok } from "@/lib/http";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Read-only status of the signed-in user's own account for the
 * dashboard. It takes no parameters: the subject is always the
 * session, so one user can never ask about another.
 */
export async function GET(request: Request) {
  const limited = await guardIpLimit(request, "auth-account-status", RATE_LIMIT_120_PER_MIN, { withHeaders: true });
  if (limited) return limited;
  const session = await getSession().catch(() => null);
  if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
  try {
    return ok(await getAccountStatus(session));
  } catch (error) {
    return handleError(error);
  }
}
