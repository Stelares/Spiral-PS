import { recoverMessageAddress, verifyTypedData } from "viem";
import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { clientKey, fail, handleError, ok, rateLimit, readJson, sameOrigin } from "@/lib/http";
import { ensurePassForAddress, getPassForAddress, maskAddress, passPath } from "@/lib/pass";
import { humanityScore } from "@/lib/score";
import { createIdentitySession, getSession } from "@/lib/session";
import { getVerificationState, recordWalletVerification, sessionVerificationFields } from "@/lib/verification";
import { startWalletAgeLookup } from "@/lib/trust-shadow";
import { signInMessage, signInTypedData } from "@/lib/auth-message";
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
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Invalid wallet address").transform((a) => a.toLowerCase()),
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
 * returns 409 ALREADY_LINKED. Linking the same wallet to the same
 * identity is idempotent. On success the identity session is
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
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail("Cross-origin request rejected", 403, "CSRF_REJECTED");
    if (!(await rateLimit(clientKey(request, "link-wallet"), 20, 60_000))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const session = await getSession().catch(() => null);
    if (!session?.identityId) return fail("Sign in required", 401, "UNAUTHORIZED");
    const { address, signature: rawSignature, method } = bodySchema.parse(await readJson(request));
    if (!(await rateLimit(`link-wallet-address:${address}`, 10, 60_000))) {
      return fail("Too many requests for this wallet", 429, "RATE_LIMITED");
    }
    const db = getDb();
    if (!db) return fail("Database not configured", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);

    // Phase 1: issue a fresh nonce to sign.
    if (!rawSignature) {
      const { nonce } = await issueIdentityNonce(session.identityId, address);
      return ok({ address, nonce, message: signInMessage(address, nonce) });
    }

    // Phase 2: verify the signature over the consumed nonce.
    const nonce = await consumeIdentityNonce(session.identityId, address);
    if (!nonce) return fail("Request a nonce first", 400, "NONCE_REQUIRED");
    let signature = (rawSignature.startsWith("0x") ? rawSignature : `0x${rawSignature}`) as `0x${string}`;
    const v = parseInt(signature.slice(-2), 16);
    if (v === 0 || v === 1) {
      signature = `${signature.slice(0, -2)}${(v + 27).toString(16).padStart(2, "0")}` as `0x${string}`;
    }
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

    const subjectHash = hashSubject(address);
    const other = await findIdentityByLinkedAccount("wallet", subjectHash);
    if (other && other.id !== session.identityId) {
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
      const agePromise = startWalletAgeLookup(address);
      const live = await humanityScore(address).catch(() => null);
      walletAgeDays = await Promise.race([
        agePromise.catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]);
      if (!live || live.checkedNetworks === 0) {
        return fail("Could not reach the score networks right now. Try again in a moment.", 503, "RPC_UNAVAILABLE");
      }
      score = live.score;
      isVerified = live.isVerified;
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
