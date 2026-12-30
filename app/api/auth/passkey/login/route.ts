import { z } from "zod";
import { ensurePasskeySchema, hasDatabase, PasskeyError, verifyAuthentication } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, guardedRoute, handleError, ok, RATE_LIMIT_10_PER_MIN, readJson } from "@/lib/http";
import { maskAddress } from "@/lib/pass";
import { createIdentitySession, createSession, getSession, isSessionConfigured } from "@/lib/session";
import {
  findIdentityByLinkedAccount,
  getLinkedWalletAddress,
  hashSubject,
  listLinkedAccounts,
} from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

const responseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.string(),
  response: z.object({
    clientDataJSON: z.string().min(1),
    authenticatorData: z.string().min(1),
    signature: z.string().min(1),
    userHandle: z.string().nullable().optional(),
  }),
});

const bodySchema = z.object({
  challenge: z.string().min(1),
  response: responseSchema,
  identityId: z.string().min(1).max(128).optional(),
  /** Confirming the account already signed in here: refuse a passkey
   *  of another account instead of switching to it. */
  confirm: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "passkey-login", limit: RATE_LIMIT_10_PER_MIN });
    if (guard) return guard;
    if (!isSessionConfigured()) return fail("Session not configured", 503, "NOT_CONFIGURED");
    const { challenge, response, identityId, confirm } = bodySchema.parse(await readJson(request));
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const { identityId: verifiedIdentity } = await verifyAuthentication(
      challenge,
      response,
      request.headers.get("host"),
      identityId ?? null,
    );
    // Reconciliation: the stored passkey key is either a real
    // identity id (new) or a wallet address (legacy, slice B).
    // Resolve to an identity session in both cases so the seal is
    // restored from the linked wallet; fall back to the legacy
    // wallet session only when no identity exists at all.
    let masked: string | null = null;
    if (confirm) {
      const session = await getSession();
      const owner = verifiedIdentity.startsWith("identity_")
        ? verifiedIdentity
        : (await findIdentityByLinkedAccount("wallet", hashSubject(verifiedIdentity)))?.id;
      const same = session?.identityId ? session.identityId === owner : session?.address === verifiedIdentity.toLowerCase();
      if (!same) return fail("That passkey belongs to a different account", 403, "OTHER_ACCOUNT");
    }
    if (verifiedIdentity.startsWith("identity_")) {
      const walletAddress = await getLinkedWalletAddress(verifiedIdentity).catch(() => null);
      const methods = (await listLinkedAccounts(verifiedIdentity).catch(() => [])).map(
        (a) => a.provider,
      );
      if (!methods.includes("passkey")) methods.push("passkey");
      await createIdentitySession(
        verifiedIdentity,
        { address: walletAddress, methods, signedInAt: Date.now() },
        request.headers.get("host"),
      );
      masked = walletAddress ? maskAddress(walletAddress) : null;
    } else {
      const identity = await findIdentityByLinkedAccount(
        "wallet",
        hashSubject(verifiedIdentity),
      ).catch(() => null);
      if (identity) {
        const methods = (await listLinkedAccounts(identity.id).catch(() => [])).map(
          (a) => a.provider,
        );
        if (!methods.includes("passkey")) methods.push("passkey");
        await createIdentitySession(
          identity.id,
          { address: verifiedIdentity.toLowerCase(), methods, signedInAt: Date.now() },
          request.headers.get("host"),
        );
      } else {
        await createSession(verifiedIdentity, request.headers.get("host"));
      }
      masked = maskAddress(verifiedIdentity);
    }
    return ok({
      maskedWallet: masked,
      // Honest scope, repeated where the user reads it: device
      // possession only, not humanity.
      note: "Signed in with a passkey. A passkey proves you control this device — it does not prove you are human.",
    });
  } catch (error) {
    if (error instanceof PasskeyError) {
      const status = error.code === "BAD_SIGNATURE" || error.code === "UNKNOWN_CREDENTIAL" ? 401 : 400;
      return fail(error.message, status, error.code);
    }
    return handleError(error);
  }
}
