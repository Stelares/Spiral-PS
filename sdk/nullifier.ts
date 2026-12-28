/**
 * Per-app / per-action audience helper for Spiral ID ZK proofs.
 *
 * Canonical encoding is `<appId>.<actionId>` — the same string
 * lib/zk-audience.ts composeScopedAudience produces. The existing
 * Groth16 circuit accepts that audience unchanged.
 *
 *   const audience = scopedAudience("my-app", "claim-role");
 *   // prove with that audience, then POST /api/zk/verify
 *   // { proof, publicSignals, appId, actionId }
 */

const APP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;
const ACTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;

export function scopedAudience(appId: string, actionId: string): string {
  if (!APP_ID_RE.test(appId) || !ACTION_ID_RE.test(actionId)) {
    throw new Error("appId and actionId must be 1–32 chars of [A-Za-z0-9_-], starting alphanumeric");
  }
  const composed = `${appId}.${actionId}`;
  if (composed.length > 64) {
    throw new Error("scoped audience must be at most 64 characters");
  }
  return composed;
}
