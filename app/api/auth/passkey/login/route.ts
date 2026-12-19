import { z } from "zod";
import { ensurePasskeySchema, hasDatabase, PasskeyError, verifyAuthentication } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, handleError, ok, rateLimit, clientKey, readJson, sameOrigin } from "@/lib/http";
import { maskAddress } from "@/lib/pass";
import { createIdentitySession, createSession, isSessionConfigured } from "@/lib/session";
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
});

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "passkey-login"), 10, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    if (!isSessionConfigured()) return fail("Session not configured", 503, "NOT_CONFIGURED");
    const { challenge, response, identityId } = bodySchema.parse(await readJson(request));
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
    if (verifiedIdentity.startsWith("identity_")) {
      const walletAddress = await getLinkedWalletAddress(verifiedIdentity).catch(() => null);
      const methods = (await listLinkedAccounts(verifiedIdentity).catch(() => [])).map(
        (a) => a.provider,
      );
      if (!methods.includes("passkey")) methods.push("passkey");
      await createIdentitySession(
        verifiedIdentity,
        { address: walletAddress, methods },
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
          { address: verifiedIdentity.toLowerCase(), methods },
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
