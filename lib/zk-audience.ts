/**
 * Per-app / per-action ZK audiences (Semaphore / World ID style).
 *
 * The circuit never changes: a scoped audience is still just an
 * audience STRING, and the nullifier is still
 * Poseidon(secret, audienceField) through the existing
 * computeNullifier (lib/zk.ts server-side, lib/zk-prove.ts in the
 * browser). Scoping is a naming discipline on top of it — the same
 * secret proves separately per app and per action, so a proof
 * recorded for one app+action cannot be replayed for another.
 *
 * THE FORMAT (exact):
 *   <appId>.<actionId>
 * where each segment matches
 *   /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/
 * (1–32 chars, starts with a letter or digit, no dots), the
 * separator is a single ".", and the composed string is at most
 * 64 chars — so it always passes AUDIENCE_RE (lib/credential.ts)
 * and the /api/zk/verify audience check unchanged.
 *
 * Why "." as the separator: it is the only AUDIENCE_RE character
 * that segments may not contain, so a strict two-segment parse is
 * unambiguous. A plain (unscoped) audience may itself contain
 * dots — that is fine, because the scope IS the string: a plain
 * audience that happens to read "myapp.vote" yields exactly the
 * same nullifier as the scoped form of the same string, which is
 * correct, not a collision. parseScopedAudience is a UI
 * convenience, never a security boundary.
 *
 * This module is browser-safe on purpose: zero imports, so the
 * dashboard and lib/zk-prove.ts can use it without pulling in
 * node:crypto (lib/credential.ts, where AUDIENCE_RE lives, is
 * server-only). PLAIN_AUDIENCE_RE below is a byte-identical copy
 * of AUDIENCE_RE — the two must stay in sync; the coverage test
 * and scripts/test-nullifier.ts check both against the same
 * cases.
 */

/** Plain-audience rule, identical to AUDIENCE_RE in lib/credential.ts. */
export const PLAIN_AUDIENCE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

/** One segment of a scoped audience: 1–32 chars, no dots. */
export const APP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;
export const ACTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;

/** Separator between the two segments of a scoped audience. */
export const SCOPED_AUDIENCE_SEPARATOR = ".";

/** Max length of a composed scoped audience (the AUDIENCE_RE cap). */
export const SCOPED_AUDIENCE_MAX_LENGTH = 64;

export function isAppId(value: string): boolean {
  return APP_ID_RE.test(value);
}

export function isActionId(value: string): boolean {
  return ACTION_ID_RE.test(value);
}

export function isPlainAudience(value: string): boolean {
  return PLAIN_AUDIENCE_RE.test(value);
}

/**
 * Compose the scoped audience for one app + one action. Throws
 * on an invalid segment or on a composed string over 64 chars.
 * Deterministic: the same (appId, actionId) always gives the same
 * string, and a different app or action always gives a different
 * string — which is what makes the nullifier per-app/per-action.
 */
export function composeScopedAudience(appId: string, actionId: string): string {
  if (!isAppId(appId)) {
    throw new Error(
      "appId must be 1–32 characters: letters, numbers, dash or underscore — no dots",
    );
  }
  if (!isActionId(actionId)) {
    throw new Error(
      "actionId must be 1–32 characters: letters, numbers, dash or underscore — no dots",
    );
  }
  const composed = `${appId}${SCOPED_AUDIENCE_SEPARATOR}${actionId}`;
  if (composed.length > SCOPED_AUDIENCE_MAX_LENGTH) {
    throw new Error("scoped audience must be at most 64 characters");
  }
  return composed;
}

/**
 * Strict parse of a scoped audience: exactly two dot-separated
 * segments, both valid ids. Returns null for anything else —
 * including a plain audience with no dot, or one with two or
 * more dots. Null means "not a scoped audience", never "invalid
 * input": a plain audience is still a legal audience, just an
 * unscoped one.
 */
export function parseScopedAudience(audience: string): { appId: string; actionId: string } | null {
  const parts = audience.split(SCOPED_AUDIENCE_SEPARATOR);
  if (parts.length !== 2) return null;
  const [appId, actionId] = parts;
  if (!isAppId(appId) || !isActionId(actionId)) return null;
  return { appId, actionId };
}

export function isScopedAudience(audience: string): boolean {
  return parseScopedAudience(audience) !== null;
}

/**
 * Resolve the audience a verify request is scoped to.
 * Callers may send a raw `audience`, or `appId` + `actionId`.
 * Sending both is allowed only when the raw audience equals the
 * composed `<appId>.<actionId>` string.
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
    const scoped = composeScopedAudience(input.appId, input.actionId);
    if (input.audience !== undefined && input.audience !== scoped) {
      throw new Error("audience does not match appId + actionId");
    }
    return { audience: scoped, appId: input.appId, actionId: input.actionId };
  }
  if (!input.audience || !isPlainAudience(input.audience)) {
    throw new Error("audience is required");
  }
  return { audience: input.audience, appId: null, actionId: null };
}
