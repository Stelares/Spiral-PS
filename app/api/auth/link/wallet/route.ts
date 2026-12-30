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
import { ensurePassForAddress, getPassForAddress, maskAddress, passPath } from "@/lib/pass";
import { requireRecentSignIn } from "@/lib/recent-sign-in";
import { createIdentitySession, getSession } from "@/lib/session";
import { getVerificationState, recordWalletVerification, sessionVerificationFields } from "@/lib/verification";
import { scoreWithAge, verifyWalletSignature } from "@/lib/wallet-verify";
import { signInMessage, signInMessageTimes } from "@/lib/auth-message";
import {
  IdentityError,
  consumeIdentityNonce,
  findIdentityByLinkedAccount,
  hashSubject,
  issueIdentityNonce,
  linkAccount,
  listLinkedAccounts,
} from "@/lib/auth-identity";

export const dynamic = "force-dynamic";

// Linking can compute a first score (live multi-network read); same
// 30s budget as the verify route.
export const maxDuration = 30;

const bodySchema = z.object({
  address: addressSchema,
  signature: z.string().regex(/^(0x)?[a-fA-F0-9]{130}$/, "Invalid signature").optional(),
  method: z.enum(["personal", "typed"]).optional(),
});

/**
 * Slice A — link a wallet to the authenticated identity.
 *
 * Two phases, one endpoint (mirrors /api/auth/nonce + /api/auth/verify):
 *  1. POST { address } -> { nonce, message } to sign. The nonce is
 *     fresh, 10-minute, single-use, stored in v2_identity_nonces.
 *  2. POST { address, signature, method? } -> verifies the signature
 *     over the nonce message (personal_sign or EIP-712, same as the
 *     wallet sign-in), consumes the nonce, and links the wallet.
 *
 * No auto-merge: a wallet already linked to a DIFFERENT identity
 * returns 409 ALREADY_LINKED. Signing with a wallet this identity
 * already has only confirms the user: { confirmed: true }. Linking a
 * new one needs a recent sign-in. On success the identity session is
 * re-issued with the updated method list and wallet address, and
 * the wallet evidence is recorded for the verification state machine
 * (lib/verification.ts). The session carries no verification claim.
 *
 * Link + verify in one signature: when the wallet has never been
 * verified here (no pass yet), linking also computes the on-chain
 * score and creates the Spiral Pass — otherwise the user would land
 * on a dashboard with no pass and a "verify" button that leads back
 * to /verify, which redirects away for a wallet session. When the
 * score networks are all unreachable, the link is refused (503) so
 * the user retries instead of landing in that dead end. A wallet
 * that already has a pass links only — no score re-read.
 *
 * DUP-A1: signature verification and the score + wallet-age read
 * are shared with /api/auth/verify via lib/wallet-verify.ts.
 * What stays different here, by design: the nonce comes from
 * issueIdentityNonce/consumeIdentityNonce (no legacy v2_users
 * nonce), no Trust V2 shadow is recorded, and a total RPC outage
 * refuses the link with 503 RPC_UNAVAILABLE instead of keeping a
 * stored score.
 */
export async function POST(request: Request) {
  try {
    const guard = await guardedRoute(request, { scope: "link-wallet", limit: RATE_LIMIT_20_PER_MIN });
    if (guard) return guard;
    const session = await getSession().catch(() => null);
    if (!session?.identityId) return fail("Sign in required", 401, "UNAUTHORIZED");
    const { address, signature: rawSignature, method } = bodySchema.parse(await readJson(request));
    if (!(await rateLimit(`link-wallet-address:${address}`, RATE_LIMIT_10_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    }
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);

    // A wallet already linked to this identity is a sign-in method: its
    // signature confirms the user. Any other wallet would be a new one.
    const subjectHash = hashSubject(address);
    const owner = await findIdentityByLinkedAccount("wallet", subjectHash);
    const confirming = owner?.id === session.identityId;
    if (!confirming) {
      const refused = await requireRecentSignIn(session);
      if (refused) return refused;
    }

    // Phase 1: issue a fresh nonce to sign.
    if (!rawSignature) {
      const { nonce, nonceId } = await issueIdentityNonce(session.identityId, address);
      // P2-12: the EIP-4361 message is built from the stored creation
      // time, so the text rebuilt at verify time from the same row is
      // byte-identical. (lib/auth-identity.ts is not edited here —
      // the timestamp is read back by nonce id.)
      const { rows } = await db.query<{ created_at: Date }>(
        "SELECT created_at FROM v2_identity_nonces WHERE id = $1",
        [nonceId],
      );
      if (!rows[0]) throw new Error("Could not read the issued nonce");
      return ok({ address, nonce, message: signInMessage(address, nonce, signInMessageTimes(new Date(rows[0].created_at))) });
    }

    // Phase 2: verify the signature over the consumed nonce.
    // Read the freshest nonce's creation time BEFORE consuming it:
    // the EIP-4361 message is rebuilt from it at verify time.
    const { rows: nonceRows } = await db.query<{ created_at: Date }>(
      `SELECT created_at FROM v2_identity_nonces
       WHERE identity_id = $1 AND address = $2 ORDER BY created_at DESC LIMIT 1`,
      [session.identityId, address],
    );
    const nonce = await consumeIdentityNonce(session.identityId, address);
    if (!nonce || !nonceRows[0]) return fail("Request a nonce first", 400, "NONCE_REQUIRED");
    const valid = await verifyWalletSignature({ address, signature: rawSignature, method, nonce, issuedAt: new Date(nonceRows[0].created_at) });
    if (!valid) return fail("Invalid signature", 401, "INVALID_SIGNATURE");

    if (confirming) {
      const linkedMethods = (await listLinkedAccounts(session.identityId)).map((account) => account.provider);
      await createIdentitySession(
        session.identityId,
        { address, methods: linkedMethods, signedInAt: Date.now() },
        new URL(request.url).host,
      );
      return ok({ confirmed: true });
    }
    if (owner) {
      return fail("This wallet is already linked to another identity", 409, "ALREADY_LINKED");
    }

    // Link + verify in one signature (see the header comment): a
    // wallet with no pass yet gets its score computed and its pass
    // created here. The age lookup runs beside the score read.
    const existingPass = await getPassForAddress(address).catch(() => null);
    let score = existingPass?.score ?? null;
    let isVerified = existingPass?.isVerified ?? false;
    let passRow = existingPass
      ? { id: existingPass.id, handle: existingPass.handle, shortCode: existingPass.shortCode, isPublic: existingPass.isPublic }
      : null;
    let walletAgeDays: number | null = null;
    if (!existingPass) {
      const scored = await scoreWithAge(address).catch(() => null);
      if (!scored || scored.live.checkedNetworks === 0) {
        return fail("Could not reach the score networks right now. Try again in a moment.", 503, "RPC_UNAVAILABLE");
      }
      walletAgeDays = await scored.waitForAge();
      score = scored.live.score;
      isVerified = scored.live.isVerified;
      await db.query(
        `INSERT INTO v2_users (address, score, is_verified) VALUES ($1, $2, $3)
         ON CONFLICT (address) DO UPDATE SET score = EXCLUDED.score, is_verified = EXCLUDED.is_verified, updated_at = now()`,
        [address, score, isVerified],
      );
      passRow = await ensurePassForAddress(address);
      if (!passRow) return fail("Could not create your Spiral Pass. Try again.", 500, "INTERNAL_ERROR");
    }

    const linked = await linkAccount(session.identityId, "wallet", subjectHash, maskAddress(address), {
      secret: address.toLowerCase(),
    });
    const accounts = await listLinkedAccounts(session.identityId);
    await createIdentitySession(
      session.identityId,
      {
        address,
        methods: accounts.map((account) => account.provider),
      },
      new URL(request.url).host,
    );
    // Append-only wallet evidence for the verification state machine.
    await recordWalletVerification(session.identityId, {
      score,
      ageDays: walletAgeDays,
    }).catch(() => null);
    const verification = await getVerificationState(session.identityId).catch(() => null);
    return ok({
      linked: { provider: linked.provider, display: linked.display },
      methods: accounts.map((account) => account.provider),
      ...(score !== null ? { score, isVerified } : {}),
      ...(passRow
        ? {
            pass: {
              id: passRow.id,
              handle: passRow.handle,
              shortCode: passRow.shortCode,
              isPublic: passRow.isPublic,
              path: passPath({ id: passRow.id, handle: passRow.handle, shortCode: passRow.shortCode }),
            },
          }
        : {}),
      ...(verification ? { verification: sessionVerificationFields(verification) } : {}),
    });
  } catch (error) {
    if (error instanceof IdentityError) return fail(error.message, error.status, error.code);
    return handleError(error);
  }
}
