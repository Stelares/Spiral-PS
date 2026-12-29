/** Which options the Discord link page opens with. */
export type LinkEntry = "signed-out" | "basic" | "wallet";

/**
 * Reads the answer of GET /api/auth/session. That route answers 200
 * with a null session when nobody is signed in, so the status alone
 * does not say whether there is a login.
 */
export function linkEntryForSession(responseOk: boolean, payload: unknown): LinkEntry {
  const session = responseOk
    ? (payload as { data?: { session?: { identityId?: string; maskedWallet?: string | null } | null } } | null)?.data
        ?.session
    : null;
  if (!session) return "signed-out";
  return session.identityId && !session.maskedWallet ? "basic" : "wallet";
}
