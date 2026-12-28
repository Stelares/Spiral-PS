import { z } from "zod";
import { ensureSchema, getDb } from "@/lib/db";
import { AUDIENCE_RE } from "@/lib/credential";
import { RATE_LIMIT_30_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, fail, handleError, ok, rateLimit, readJson } from "@/lib/http";
import {
  ACTION_ID_RE,
  APP_ID_RE,
  composeScopedAudience,
} from "@/lib/zk-audience";
import {
  audienceToField,
  isFieldElement,
  nullifierHash,
  verifyZkProof,
} from "@/lib/zk";

export const dynamic = "force-dynamic";

// Stage 3: Groth16 verification is CPU-heavy single-thread work;
// same 30s budget as the Discord/Stripe routes.
export const maxDuration = 30;

const FieldElement = z.string().refine(isFieldElement, "must be a bn128 field element");
const Proof = z.object({
  pi_a: z.tuple([FieldElement, FieldElement, FieldElement]),
  pi_b: z.tuple([
    z.tuple([FieldElement, FieldElement]),
    z.tuple([FieldElement, FieldElement]),
    z.tuple([FieldElement, FieldElement]),
  ]),
  pi_c: z.tuple([FieldElement, FieldElement, FieldElement]),
  protocol: z.literal("groth16"),
  curve: z.literal("bn128"),
});

const Body = z
  .object({
    proof: Proof,
    publicSignals: z.tuple([FieldElement, FieldElement, FieldElement, FieldElement]),
    audience: z.string().regex(AUDIENCE_RE).optional(),
    appId: z.string().regex(APP_ID_RE).optional(),
    actionId: z.string().regex(ACTION_ID_RE).optional(),
  })
  .refine((body) => Boolean(body.audience) || (Boolean(body.appId) && Boolean(body.actionId)), {
    message: "audience or appId + actionId is required",
  });

/**
 * Verifies a Spiral ID zero-knowledge proof of humanity.
 *
 * Deliberately cross-origin: third-party verifiers call this from
 * their own backends. There is no session and no CSRF token — the
 * only state change is recording the nullifier (first-write-wins),
 * which is exactly the anti-replay property.
 *
 * Checks, in order: Groth16 proof valid against the published
 * verification key; the audience field matches the named audience
 * (legacy `audience`, or the scoped audience composed from
 * `appId` + `actionId` as `<appId>.<actionId>` — see
 * lib/zk-audience.ts; no circuit change, the composed string is
 * still just an audience); the commitment is registered and
 * unexpired; the nullifier was never used for this audience. A
 * replayed proof fails the nullifier check, and a proof recorded
 * for one app+action cannot be replayed for another.
 */
export async function POST(request: Request) {
  try {
    if (!(await rateLimit(clientKey(request, "zk-verify"), RATE_LIMIT_30_PER_MIN, RATE_LIMIT_WINDOW_1M_MS))) {
      return fail("Too many requests", 429, "RATE_LIMITED");
    }
    const parsed = Body.parse((await readJson(request)) ?? {});
    const { proof, publicSignals, audience: rawAudience, appId: rawAppId, actionId: rawActionId } = parsed;
    // Resolve the audience: a scoped request composes
    // `<appId>.<actionId>`; a legacy request sends the audience
    // verbatim. Sending both is allowed only when the audience
    // equals the composed scope, so a proof cannot be replayed
    // under a different label.
    let audience: string;
    let appId: string | null = null;
    let actionId: string | null = null;
    if (rawAppId !== undefined || rawActionId !== undefined) {
      if (!rawAppId || !rawActionId) {
        return fail("appId and actionId must both be provided", 400, "VALIDATION_ERROR");
      }
      try {
        const scoped = composeScopedAudience(rawAppId, rawActionId);
        if (rawAudience !== undefined && rawAudience !== scoped) {
          return fail("audience does not match appId + actionId", 400, "VALIDATION_ERROR");
        }
        audience = scoped;
        appId = rawAppId;
        actionId = rawActionId;
      } catch (error) {
        return fail(error instanceof Error ? error.message : "Invalid audience scope", 400, "VALIDATION_ERROR");
      }
    } else if (rawAudience !== undefined) {
      audience = rawAudience;
    } else {
      return fail("audience or appId + actionId is required", 400, "VALIDATION_ERROR");
    }
    const [commitment, nullifier, thresholdBand, audienceField] = publicSignals;
    if (audienceToField(audience) !== audienceField) {
      return fail("Audience does not match the proof", 400, "AUDIENCE_MISMATCH");
    }
    if (!(await verifyZkProof(proof, publicSignals))) {
      return fail("Invalid zero-knowledge proof", 400, "INVALID_PROOF");
    }
    const db = getDb();
    if (!db) return fail("Database unavailable", 503, "DB_UNAVAILABLE");
    await ensureSchema(db);
    const { rows } = await db.query(
      "SELECT 1 FROM v2_zk_commitments WHERE commitment = $1 AND expires_at > now()",
      [commitment],
    );
    if (rows.length === 0) {
      return fail("Commitment is not registered or has expired", 400, "COMMITMENT_NOT_REGISTERED");
    }
    const nh = nullifierHash(nullifier);
    // Atomic first-write-wins: the SELECT-then-INSERT this replaced
    // had a race — two concurrent replays of the same valid proof
    // could both pass the SELECT and both verify. The INSERT itself
    // is the check now (nullifier_hash is the primary key): if it
    // inserts 0 rows, the nullifier was already used.
    const inserted = await db.query(
      "INSERT INTO v2_zk_nullifiers (nullifier_hash, audience) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1",
      [nh, audience],
    );
    if ((inserted.rowCount ?? 0) === 0) {
      return fail("This proof was already used for this audience", 400, "NULLIFIER_REUSED");
    }
    return ok({
      verifiedHuman: true,
      thresholdBand: Number(thresholdBand),
      audience,
      ...(appId ? { appId } : {}),
      ...(actionId ? { actionId } : {}),
      commitment,
    });
  } catch (error) {
    return handleError(error);
  }
}
