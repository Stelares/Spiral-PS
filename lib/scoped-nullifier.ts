import { createHash } from "node:crypto";
import { AUDIENCE_RE } from "./credential";

/**
 * Per-app / per-action nullifier scope (Semaphore / World ID style).
 *
 * The Groth16 circuit already computes
 *   nullifier = Poseidon(secret, audienceField)
 * where audienceField is a hash of a free-form audience string. That
 * is already an external nullifier: one proof per (identity, audience).
 *
 * What was missing is an explicit, domain-separated encoding of
 * (appId, actionId) so two actions in the same app cannot reuse a
 * proof, and two apps cannot collide on a short name. This module
 * maps (appId, actionId) onto an audience string the EXISTING circuit
 * already accepts — no circuit recompile, no new trusted setup.
 *
 * Encoding:
 *   audience = "s" + SHA-256("spiral-id-zk-scope-v1\\n" + appId + "\\n" + actionId)[0..32]
 * The leading "s" plus 32 hex chars always matches AUDIENCE_RE.
 *
 * Replay protection stays where it already lives: POST /api/zk/verify
 * records the circuit nullifier (hashed) and rejects a second use of
 * the same proof for the same scoped audience.
 */

export const SCOPE_ID_RE = AUDIENCE_RE;

export function isScopeId(value: unknown): value is string {
  return typeof value === "string" && SCOPE_ID_RE.test(value);
}

/** Domain-separated audience string for (appId, actionId). */
export function scopedAudience(appId: string, actionId: string): string {
  if (!SCOPE_ID_RE.test(appId) || !SCOPE_ID_RE.test(actionId)) {
    throw new Error("appId and actionId must match the audience format");
  }
  const digest = createHash("sha256")
    .update(`spiral-id-zk-scope-v1\n${appId}\n${actionId}`, "utf8")
    .digest("hex");
  return `s${digest.slice(0, 32)}`;
}

/**
 * Resolve the audience a verify request is scoped to.
 * Callers may send either a raw `audience` (legacy, still valid) or
 * `appId` + `actionId`. Sending both is allowed only when the raw
 * audience equals the scoped encoding — otherwise the request is
 * rejected so a proof cannot be replayed under a different label.
 */
export function resolveVerifyAudience(input: {
  audience?: string;
  appId?: string;
  actionId?: string;
}): { audience: string; appId: string | null; actionId: string | null } {
  const hasScope = input.appId !== undefined || input.actionId !== undefined;
  if (hasScope) {
    if (!input.appId || !input.actionId) {
      throw new Error("appId and actionId must both be provided");
    }
    const scoped = scopedAudience(input.appId, input.actionId);
    if (input.audience !== undefined && input.audience !== scoped) {
      throw new Error("audience does not match appId + actionId");
    }
    return { audience: scoped, appId: input.appId, actionId: input.actionId };
  }
  if (!input.audience || !AUDIENCE_RE.test(input.audience)) {
    throw new Error("audience is required");
  }
  return { audience: input.audience, appId: null, actionId: null };
}
