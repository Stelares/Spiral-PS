import { recoverMessageAddress, verifyTypedData } from "viem";
import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";
import { maskAddress, newPassId, passNeedsRevalidation, passPath } from "@/lib/pass";
import { newShortCode } from "@/lib/short-code";
import { humanityScore } from "@/lib/score";
import { createIdentitySession, getSession, isSessionConfigured } from "@/lib/session";
import { getVerificationState, recordWalletVerification, sessionVerificationFields } from "@/lib/verification";
import { signInMessage, signInTypedData } from "@/lib/auth-message";
import {
  IdentityError,
  createIdentity,
  findIdentityByLinkedAccount,
  hashSubject,
  linkAccount,
} from "@/lib/auth-identity";
import { decryptField } from "@/lib/crypto";
import { experimentalTrustV2Field, recordTrustShadow, startWalletAgeLookup } from "@/lib/trust-shadow";

export const dynamic = "force-dynamic";

// Stage 3: wallet verify does a live multi-network score read (see
// /api/verify); same 30s budget as the Discord/Stripe routes.
export const maxDuration = 30;

const bodySchema = z.object({
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid wallet address").transform((a) => a.toLowerCase()),
  signature: z.string().regex(/^(0x)?[a-fA-F0-9]{130}$/, "Invalid signature"),
  method: z.enum(["personal", "typed"]).optional(),
  /**
   * Experimental opt-in: include a Trust Engine v2 preview in the
   * response. Additive only — it never changes `score`, `isVerified`,
   * or any seal. Default off.
   */
  experimentalTrustV2: z.boolean().optional(),
});

/**
 * Verifies wallet ownership (signature over the one-time nonce), computes the
 * humanity score on the server, creates the Spiral Pass if needed and starts
 * the session. The client never supplies a score.
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "verify"), 20, 60_000))) return fail("Too many requests", 429, "RATE_LIMITED");
    if (!isSessionConfigured()) return fail("Session not configured", 503, "NOT_CONFIGURED");
    const { address, signature: rawSignature, method, experimentalTrustV2 } = bodySchema.parse(await readJson(request));
    if (!(await rateLimit(`verify-address:${address}`, 10, 60_000))) return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);

    const { rows } = await db.query<{ nonce: string | null; nonce_created_at: Date | null; score: number; is_verified: boolean; created_at: Date; updated_at: Date }>(
      "SELECT nonce, nonce_created_at, score, is_verified, created_at, updated_at FROM v2_users WHERE address = $1",
      [address],
    );
    const row = rows[0];
    if (!row?.nonce || !row.nonce_created_at) return fail("Request a nonce first", 400, "NONCE_REQUIRED");
    if (Date.now() - new Date(row.nonce_created_at).getTime() > 10 * 60_000) {
      return fail("Nonce expired, try again", 400, "NONCE_EXPIRED");
    }

    // Accept whatever format the wallet produced: personal_sign or EIP-712
    // typed data, with or without 0x, and v as 27/28 or 0/1.
    let signature = (rawSignature.startsWith("0x") ? rawSignature : `0x${rawSignature}`) as `0x${string}`;
    const v = parseInt(signature.slice(-2), 16);
    if (v === 0 || v === 1) {
      signature = `${signature.slice(0, -2)}${(v + 27).toString(16).padStart(2, "0")}` as `0x${string}`;
    }
    const nonce = decryptField(row.nonce);
    const message = signInMessage(address, nonce);
    let valid = false;
    if (method !== "typed") {
      const recovered = await recoverMessageAddress({ message, signature }).catch(() => null);
      valid = recovered?.toLowerCase() === address;
    }
    if (!valid) {
      valid = await verifyTypedData({
        address: address as `0x${string}`,
        ...signInTypedData(address, nonce),
        signature,
      }).catch(() => false);
    }
    if (!valid) return fail("Invalid signature", 401, "INVALID_SIGNATURE");

    // Consume the nonce atomically so it cannot be replayed.
    const consumed = await db.query(
      "UPDATE v2_users SET nonce = NULL, nonce_created_at = NULL WHERE address = $1 AND nonce = $2",
      [address, row.nonce],
    );
    if (consumed.rowCount === 0) return fail("Nonce already used", 400, "NONCE_USED");

    // Trust Engine V2 SHADOW MODE: the wallet-age lookup starts in
    // parallel with the V1 score read so it hides inside the score
    // latency. V2 is computed from the SAME live result and recorded
    // as an aggregate-only row; it never influences `score`,
    // `isVerified`, the pass, or the session below.
    const agePromise = startWalletAgeLookup(address);
    const live = await humanityScore(address);
    const trustV2 = live.checkedNetworks > 0
      ? await recordTrustShadow(db, live, { agePromise })
      : null;
    // Wallet age for the verification evidence row (option A leg).
    // The lookup already ran in parallel with the score read; wait
    // at most 2 s more for it — unknown age caps, never fraud, so a
    // slow lookup just records no age instead of blocking the verify.
    const walletAgeDays = await Promise.race([
      agePromise.catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
    ]);
    // Was this wallet's score stale before this verify? A re-verify
    // that crosses the 90-day revalidation boundary ends the legacy
    // grandfathering permanently (see lib/verification.ts).
    const wasStaleBeforeVerify = row
      ? passNeedsRevalidation(row.updated_at)
      : false;
    // A partial read (some RPCs down) never lowers the stored score; a
    // total outage keeps whatever was stored before.
    const storedScore = Number(row.score) || 0;
    const keepStored =
      live.checkedNetworks === 0 || (!live.complete && live.score < storedScore);
    const score = keepStored ? storedScore : live.score;
    const isVerified = keepStored ? Boolean(row.is_verified) : live.isVerified;
    if (!keepStored) {
      await db.query(
        "UPDATE v2_users SET score = $2, is_verified = $3, updated_at = now() WHERE address = $1",
        [address, score, isVerified],
      );
    }
    let pass: { rows: { id: string; handle: string | null; short_code: string | null; is_public: boolean }[] } | null = null;
    for (let attempt = 0; attempt < 5 && !pass; attempt++) {
      try {
        pass = await db.query<{ id: string; handle: string | null; short_code: string | null; is_public: boolean }>(
          `INSERT INTO v2_passes (id, address, short_code) VALUES ($1, $2, $3)
           ON CONFLICT (address) DO UPDATE
             SET updated_at = now(),
                 short_code = COALESCE(v2_passes.short_code, EXCLUDED.short_code)
           RETURNING id, handle, short_code, is_public`,
          [newPassId(), address, newShortCode()],
        );
      } catch (error) {
        if ((error as { code?: string }).code !== "23505" || attempt === 4) throw error;
        // Short-code collision: generate another one.
      }
    }
    if (!pass) return fail("Could not create your Spiral Pass. Try again.", 500, "INTERNAL_ERROR");

    // Session: a visitor verifying with a bare wallet gets an
    // identity session, not a wallet-only one (P1 §2.1, §3.2). The
    // wallet is bound to a fresh identity on first verify — the same
    // binding pattern as the OIDC callback — or to the identity it is
    // already linked to. A caller who is ALREADY signed in as an
    // identity (e.g. Google, passkey) and is now linking a wallet
    // keeps that identity: createSession(address) would silently
    // replace the Google session with a wallet-only one and drop the
    // login methods. Linking is idempotent when the wallet is already
    // linked to this same identity, and 409 when it belongs to a
    // DIFFERENT identity — no auto-merge, same rule as
    // POST /api/auth/link/wallet.
    //
    // The session carries NO verification claim (P1): whether the
    // identity holds Verified Human is read fresh from the DB by
    // lib/verification.ts, and the wallet evidence is recorded below
    // as an append-only verification row.
    const existingSession = await getSession().catch(() => null);
    let identityId: string;
    if (existingSession?.identityId) {
      const other = await findIdentityByLinkedAccount("wallet", hashSubject(address));
      if (other && other.id !== existingSession.identityId) {
        return fail("This wallet is already linked to another identity", 409, "ALREADY_LINKED");
      }
      try {
        await linkAccount(existingSession.identityId, "wallet", hashSubject(address), maskAddress(address), {
          secret: address.toLowerCase(),
        });
      } catch (error) {
        if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
        throw error;
      }
      const methods = Array.from(new Set([...(existingSession.methods ?? []), "wallet"]));
      await createIdentitySession(
        existingSession.identityId,
        { address, methods },
        new URL(request.url).host,
      );
      identityId = existingSession.identityId;
    } else {
      const other = await findIdentityByLinkedAccount("wallet", hashSubject(address));
      if (other) {
        identityId = other.id;
      } else {
        const freshIdentity = await createIdentity();
        try {
          await linkAccount(freshIdentity.id, "wallet", hashSubject(address), maskAddress(address), {
            secret: address.toLowerCase(),
          });
        } catch (error) {
          if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
          throw error;
        }
        identityId = freshIdentity.id;
      }
      await createIdentitySession(
        identityId,
        { address, methods: ["wallet"] },
        new URL(request.url).host,
      );
    }
    // Append-only wallet evidence for the verification state machine.
    // Best-effort: a store failure must never fail the verify itself.
    await recordWalletVerification(identityId, {
      score,
      ageDays: walletAgeDays,
      revalidatedAfterStale: wasStaleBeforeVerify,
    }).catch(() => null);
    const verification = await getVerificationState(identityId).catch(() => null);
    const p = pass.rows[0];
    return ok({
      address,
      score,
      isVerified,
      // `isVerified` is the wallet score seal (activity >= 50) — a
      // legacy field kept for compatibility. The honest seal is
      // `verification.verifiedHuman` under the new bar (option A:
      // score >= 50 + fresh human check + wallet active 90+ days,
      // or the grandfathered legacy seal until revalidation).
      ...(verification ? { verification: sessionVerificationFields(verification) } : {}),
      pass: { id: p.id, handle: p.handle, shortCode: p.short_code, isPublic: p.is_public, path: passPath({ id: p.id, handle: p.handle, shortCode: p.short_code }) },
      ...(experimentalTrustV2 && trustV2 ? { trustV2Experimental: experimentalTrustV2Field(trustV2) } : {}),
    });
  } catch (error) { return handleError(error); }
}
