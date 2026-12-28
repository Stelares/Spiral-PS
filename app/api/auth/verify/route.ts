import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { addressSchema } from "@/lib/address";
import {
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_WINDOW_1M_MS,
  fail,
  guardedRoute,
  handleError,
  ok,
  rateLimit,
  readJson,
} from "@/lib/http";
import { maskAddress, newPassId, passNeedsRevalidation, passPath } from "@/lib/pass";
import { newShortCode } from "@/lib/short-code";
import { createIdentitySession, getSession, isSessionConfigured } from "@/lib/session";
import { getVerificationState, getCurrentHumanCheckEvidence, recordWalletVerification, sessionVerificationFields } from "@/lib/verification";
import {
  IDENTITY_NONCE_TTL_MS,
  IdentityError,
  createIdentity,
  findIdentityByLinkedAccount,
  hashSubject,
  linkAccount,
} from "@/lib/auth-identity";
import { decryptField } from "@/lib/crypto";
import { scoreWithAge, verifyWalletSignature } from "@/lib/wallet-verify";
import { observeFundingCluster } from "@/lib/funding-cluster";
import { experimentalTrustV2Field, recordTrustShadow } from "@/lib/trust-shadow";
import { isSolanaAddress } from "@/lib/adapters/solana";

export const dynamic = "force-dynamic";

// Stage 3: wallet verify does a live multi-network score read (see
// /api/verify); same 30s budget as the Discord/Stripe routes.
export const maxDuration = 30;

const bodySchema = z.object({
  address: addressSchema,
  signature: z.string().regex(/^(0x)?[a-fA-F0-9]{130}$/, "Invalid signature"),
  method: z.enum(["personal", "typed"]).optional(),
  /**
   * Experimental opt-in: include a Trust Engine v2 preview in the
   * response. Additive only — it never changes `score`, `isVerified`,
   * or any seal. Default off.
   */
  experimentalTrustV2: z.boolean().optional(),
  /**
   * Optional Solana address for the SHADOW-ONLY Solana read
   * (Phase 8). The address is used once for an Alchemy Solana
   * shadow fetch inside the trust shadow and is never stored,
   * never logged, and never changes `score`, `isVerified`, the
   * pass, or the session. The aggregate observation (signature
   * count, wallet age, what-if points at the suggested cap 18)
   * lands in the shadow row and, when `experimentalTrustV2` is
   * on, in the experimental response field. No Solana address
   * means no Solana observation — the shadow row records that.
   */
  solanaAddress: z.string().refine(isSolanaAddress, "Invalid Solana address").optional(),
});

/**
 * Verifies wallet ownership (signature over the one-time nonce), computes the
 * humanity score on the server, creates the Spiral Pass if needed and starts
 * the session. The client never supplies a score.
 *
 * DUP-A1: signature verification and the score + wallet-age read
 * are shared with /api/auth/link/wallet via lib/wallet-verify.ts.
 * What stays different here, by design: the nonce is the legacy
 * one in v2_users (decryptField, consumed via UPDATE nonce=NULL),
 * the Trust V2 shadow is recorded, and a partial score read keeps
 * the stored score instead of refusing.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "verify", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    if (!isSessionConfigured()) return fail("Session not configured", 503, "NOT_CONFIGURED");
    const { address, signature: rawSignature, method, experimentalTrustV2, solanaAddress } = bodySchema.parse(await readJson(request));
    if (!(await rateLimit(`verify-address:${address}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);

    const { rows } = await db.query<{ nonce: string | null; nonce_created_at: Date | null; score: number; is_verified: boolean; created_at: Date; updated_at: Date }>(
      "SELECT nonce, nonce_created_at, score, is_verified, created_at, updated_at FROM v2_users WHERE address = $1",
      [address],
    );
    const row = rows[0];
    if (!row?.nonce || !row.nonce_created_at) return fail("Request a nonce first", 400, "NONCE_REQUIRED");
    if (Date.now() - new Date(row.nonce_created_at).getTime() > IDENTITY_NONCE_TTL_MS) {
      return fail("Nonce expired, try again", 400, "NONCE_EXPIRED");
    }

    const nonce = decryptField(row.nonce);
    const valid = await verifyWalletSignature({ address, signature: rawSignature, method, nonce });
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
    //
    // The human-check evidence is read here too (2026-12-21): the
    // shadow table has human_check_known/fresh columns, but no call
    // site ever passed a check, so every production row recorded
    // known=false. The identity is looked up BEFORE the shadow row
    // — a first-time wallet has no identity yet, so there is
    // genuinely no check on record and the row says so. Best
    // effort: a store failure degrades to no evidence, never to a
    // failed verify. The lookup is reused below, so the identity is
    // not read twice.
    const linkedIdentity = await findIdentityByLinkedAccount("wallet", hashSubject(address)).catch(() => null);
    const humanCheck = linkedIdentity
      ? await getCurrentHumanCheckEvidence(linkedIdentity.id).catch(() => null)
      : null;
    const scored = await scoreWithAge(address);
    const live = scored.live;
    const trustV2 = live.checkedNetworks > 0
      ? await recordTrustShadow(db, live, {
          agePromise: scored.agePromise,
          humanCheck,
          // Shadow experimental signals (opt-in): this verify just
          // did a fresh live score read, so the revalidation clock
          // starts now — pass the read time, not a stored timestamp.
          experimental: true,
          scoreUpdatedAt: new Date(),
          // Phase 7 history (shadow only): the wallet address
          // lets the shadow derive anomaly/decay inputs from
          // Alchemy history when a key is configured; without a
          // key nothing is fetched and nothing changes.
          historyAddress: address,
          // Phase 8 Solana (shadow only): when the caller supplied
          // a Solana address, the shadow reads it once through
          // Alchemy Solana and records the aggregate observation
          // (never the address, never a live point). Without an
          // address there is no Solana observation.
          solanaAddress,
        })
      : null;
    // Wallet age for the verification evidence row (option A leg).
    // The lookup already ran in parallel with the score read; wait
    // at most 2 s more for it — unknown age caps, never fraud, so a
    // slow lookup just records no age instead of blocking the verify.
    const walletAgeDays = await scored.waitForAge();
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
    // Funding-cluster observation is best-effort: a history miss never
    // fails verification, and the stored V1 score is left unchanged.
    await observeFundingCluster(db, address, score).catch(() => null);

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
      const other = linkedIdentity;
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
      const other = linkedIdentity;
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
