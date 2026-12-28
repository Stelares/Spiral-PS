/**
 * Per-app / per-action audience helper for Spiral ID ZK proofs.
 *
 * Maps (appId, actionId) onto the audience string the existing
 * Groth16 circuit already accepts. Same encoding as
 * lib/scoped-nullifier.ts — SHA-256, domain-separated, 33 chars.
 *
 *   const audience = await scopedAudience("my-app", "claim-role");
 *   // prove with that audience, then POST /api/zk/verify
 *   // { proof, publicSignals, appId, actionId }
 */

const SCOPE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function scopedAudience(appId: string, actionId: string): Promise<string> {
  if (!SCOPE_ID_RE.test(appId) || !SCOPE_ID_RE.test(actionId)) {
    throw new Error("appId and actionId must be 1–64 chars of [A-Za-z0-9._-], starting alphanumeric");
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`spiral-id-zk-scope-v1\n${appId}\n${actionId}`),
  );
  return `s${bytesToHex(new Uint8Array(digest)).slice(0, 32)}`;
}
