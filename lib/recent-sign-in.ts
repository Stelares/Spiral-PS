import { hasRecoveryCodes, listLinkedAccounts } from "./auth-identity";
import { fail } from "./http";
import { getProviderStatus } from "./oidc";
import { listPasskeys } from "./passkey";
import { passkeyOwnerKeys } from "./passkey-routes";
import { sessionIsRecentlyAuthenticated, type SessionData } from "./session";

export interface UsableMethods {
  wallet: boolean;
  google: boolean;
  passkey: boolean;
  recovery: boolean;
}

/** What this person can sign in with right now. */
export async function usableSignInMethods(session: SessionData): Promise<UsableMethods> {
  const { identityId } = session;
  const providers = identityId
    ? (await listLinkedAccounts(identityId)).map((account) => account.provider)
    : ["wallet"];
  const passkeys = await Promise.all(passkeyOwnerKeys(session).map((key) => listPasskeys(key)));
  return {
    wallet: providers.includes("wallet"),
    google: providers.includes("google") && getProviderStatus("google").configured,
    passkey: passkeys.some((list) => list.length > 0),
    recovery: identityId ? await hasRecoveryCodes(identityId) : false,
  };
}

/**
 * Adding or removing a sign-in method needs a sign-in from the last 15
 * minutes. Returns the refusal, or null when the change may go ahead.
 *
 * Someone with no method left to sign in with is let through: asking
 * them to sign in again would lock them out for good.
 */
export async function requireRecentSignIn(session: SessionData): Promise<Response | null> {
  if (sessionIsRecentlyAuthenticated(session.createdAt)) return null;
  const methods = await usableSignInMethods(session).catch(() => null);
  if (methods && !Object.values(methods).some(Boolean)) return null;
  return fail("Sign in again to change your sign-in methods", 403, "RECENT_AUTH_REQUIRED");
}
