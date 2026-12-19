import { z } from "zod";
import { ensurePasskeySchema, hasDatabase, PasskeyError, verifyRegistration } from "@/lib/passkey";
import { getDb } from "@/lib/db";
import { fail, handleError, ok, rateLimit, clientKey, readJson, sameOrigin } from "@/lib/http";
import { getSession } from "@/lib/session";
import { hashSubject, linkAccount } from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

const responseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.string(),
  response: z.object({
    clientDataJSON: z.string().min(1),
    attestationObject: z.string().min(1),
    transports: z.array(z.string()).optional(),
  }),
});

const bodySchema = z.object({
  challenge: z.string().min(1),
  response: responseSchema,
});

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "passkey-register"), 10, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const session = await getSession();
    if (!session) return fail("Sign in first", 401, "UNAUTHORIZED");
    const identityKey = session.identityId ?? session.address;
    if (!identityKey) return fail("Sign in first", 401, "UNAUTHORIZED");
    const { challenge, response } = bodySchema.parse(await readJson(request));
    if (!hasDatabase()) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    const db = getDb();
    if (db) await ensurePasskeySchema(db).catch(() => null);
    const result = await verifyRegistration(identityKey, challenge, response, request.headers.get("host"));
    // Reconciliation: when the session carries a real identity id,
    // record the passkey as a linked login method on it (idempotent,
    // never auto-merges). Wallet-only sessions keep the legacy
    // wallet-address key and need no linked-account row.
    if (session.identityId) {
      await linkAccount(
        session.identityId,
        "passkey",
        hashSubject(result.credentialId),
        "Passkey",
      ).catch(() => null);
    }
    return ok({
      credentialId: result.credentialId,
      // A passkey proves possession of a device credential. It does
      // NOT prove humanity and never changes the score or seal.
      note: "Passkey registered. It signs you in on this device — it does not prove you are human.",
    });
  } catch (error) {
    if (error instanceof PasskeyError) {
      const status =
        error.code === "CREDENTIAL_TAKEN" ? 409 : error.code === "CHALLENGE_INVALID" ? 400 : 400;
      return fail(error.message, status, error.code);
    }
    return handleError(error);
  }
}
