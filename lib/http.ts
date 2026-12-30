import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { LEGACY_SECRET_REMOVAL_DATE, hashesEqual, sha256Hex } from "./crypto";
import { maskSensitiveInText } from "./mask";
import { RATE_LIMIT_WINDOW_1M_MS, rateLimit, rateLimitInfo } from "./rate-limit";

export function ok<T>(data: T, status = 200, headers?: Record<string, string>) {
  return NextResponse.json({ success: true, data }, { status, headers });
}

export function fail(message: string, status = 400, code = "ERROR", headers?: Record<string, string>) {
  return NextResponse.json({ success: false, error: { message, code } }, { status, headers });
}

export class PayloadTooLargeError extends Error {
  constructor() { super("Request body too large"); }
}

export function handleError(error: unknown) {
  if (error instanceof PayloadTooLargeError) {
    return fail("Request body too large", 413, "PAYLOAD_TOO_LARGE");
  }
  if (error instanceof ZodError) {
    return fail(error.issues[0]?.message ?? "Invalid request", 400, "VALIDATION_ERROR");
  }
  const code = (error as { code?: string })?.code;
  if (code === "23505") return fail("That handle is already taken", 409, "CONFLICT");
  // P2-4 — log only the message (+ code when present), never the
  // raw error object: a DB/driver error can carry values. The
  // message itself is masked too: a unique-violation DETAIL or a
  // path echo can carry a 64-hex commitment/nullifier hash, a
  // wallet address or a Pass id.
  const message = error instanceof Error ? error.message : String(error);
  console.error("[api]", code ? `${code}: ${maskSensitiveInText(message)}` : maskSensitiveInText(message));
  return fail("Internal server error", 500, "INTERNAL_ERROR");
}

export async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 16_384) throw new PayloadTooLargeError();
  const text = await request.text();
  if (text.length > 16_384) throw new PayloadTooLargeError();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** CSRF guard for state-changing POSTs: an Origin header is required and
 *  must match the host. Browsers always send Origin on POST; the session
 *  cookie is also SameSite=Lax. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/** P2-5 — legacy `SPIRALID_API_KEY` deprecation. The shared legacy
 *  key has no id, no scope and no per-key revocation (only deleting
 *  the env var kills it); `spiral_live_…` keys are the supported
 *  path. Removal date: 2027-06-18 (DUP-A5: the date lives in exactly
 *  one place, lib/crypto.ts — this file imports it, it does not
 *  re-declare it). Until then it keeps working, but every process
 *  logs one warning while it is configured so the removal is not a
 *  surprise. */
let legacyApiKeyWarned = false;

/** Optional platform API key (SPIRALID_API_KEY). Public verification works
 *  without it, rate-limited; the key only raises trust for integrations. */
export function hasApiKey(request: Request): boolean {
  const configured = process.env.SPIRALID_API_KEY;
  if (!configured) return false;
  if (!legacyApiKeyWarned) {
    legacyApiKeyWarned = true;
    console.warn(
      `[auth] SPIRALID_API_KEY is deprecated and will be removed on ${LEGACY_SECRET_REMOVAL_DATE}. ` +
        "Migrate integrations to spiral_live_ API keys (dashboard Developers panel).",
    );
  }
  const given = request.headers.get("x-api-key") || request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!given) return false;
  // Both sides are SHA-256 digests (same length); hashesEqual (M3)
  // is the single timing-safe comparison for the codebase.
  return hashesEqual(sha256Hex(given), sha256Hex(configured));
}

/**
 * Route guard (DUP-R1): the `sameOrigin` CSRF check + the per-IP
 * rate limit that ~30 routes used to copy as two lines each, with
 * the origin check always first. Returns the failure response, or
 * `null` when the request passes — routes do
 * `const guard = await guardedRoute(request, {...}); if (guard) return guard;`
 *
 * Variants are parameters, not new copies:
 * - `originMessage`/`originCode`: routes with a different contract
 *   (stripe/claim, stripe/guild-check: "Invalid origin" /
 *   INVALID_ORIGIN) pass theirs; the default is the standard
 *   "Cross-origin request rejected" / CSRF_REJECTED.
 * - `originResponse`: routes whose origin failure is not a `fail()`
 *   envelope (connect/consent answers OAuth JSON) pass a factory.
 * - `limitMessage`: the 429 message when it is not "Too many requests".
 * - `withHeaders`: routes that answer a limit trip with the standard
 *   RateLimit headers (rateLimitInfo + rateLimited) instead of a
 *   plain `fail()` 429 — logout, linked, revoke-all, recover,
 *   connect/consent.
 * - Omit `limit` to guard the origin only, or pass `skipOrigin`
 *   to guard only the limit (routes whose preamble interleaves
 *   another check between the two, e.g. stripe/claim parses the
 *   body before the IP limit).
 */
export interface GuardOptions {
  scope?: string;
  limit?: number;
  windowMs?: number;
  originMessage?: string;
  originCode?: string;
  originResponse?: (request: Request) => NextResponse;
  limitMessage?: string;
  withHeaders?: boolean;
  skipOrigin?: boolean;
}

export function guardOrigin(
  request: Request,
  opts: Pick<GuardOptions, "originMessage" | "originCode" | "originResponse"> = {},
): NextResponse | null {
  if (sameOrigin(request)) return null;
  if (opts.originResponse) return opts.originResponse(request);
  return fail(
    opts.originMessage ?? "Cross-origin request rejected",
    403,
    opts.originCode ?? "CSRF_REJECTED",
  );
}

export async function guardIpLimit(
  request: Request,
  scope: string,
  limit: number,
  opts: Pick<GuardOptions, "windowMs" | "limitMessage" | "withHeaders"> = {},
): Promise<NextResponse | null> {
  const windowMs = opts.windowMs ?? RATE_LIMIT_WINDOW_1M_MS;
  if (opts.withHeaders) {
    const info = await rateLimitInfo(clientKey(request, scope), limit, windowMs);
    return info.allowed ? null : rateLimited(info);
  }
  if (await rateLimit(clientKey(request, scope), limit, windowMs)) return null;
  return fail(opts.limitMessage ?? "Too many requests", 429, "RATE_LIMITED");
}

export async function guardedRoute(
  request: Request,
  opts: GuardOptions,
): Promise<NextResponse | null> {
  if (!opts.skipOrigin) {
    const origin = guardOrigin(request, opts);
    if (origin) return origin;
  }
  if (opts.limit !== undefined && opts.scope !== undefined) {
    const limited = await guardIpLimit(request, opts.scope, opts.limit, opts);
    if (limited) return limited;
  }
  return null;
}

// Shared rate limiting (Redis -> Postgres -> memory) lives in
// lib/rate-limit.ts so limits hold across serverless instances.
export {
  rateLimit,
  rateLimitInfo,
  type RateLimitInfo,
  RATE_LIMIT_WINDOW_1M_MS,
  RATE_LIMIT_WINDOW_1H_MS,
  RATE_LIMIT_WINDOW_1D_MS,
  RATE_LIMIT_5_PER_MIN,
  RATE_LIMIT_10_PER_MIN,
  RATE_LIMIT_20_PER_MIN,
  RATE_LIMIT_30_PER_MIN,
  RATE_LIMIT_60_PER_MIN,
  RATE_LIMIT_120_PER_MIN,
  RATE_LIMIT_300_PER_MIN,
} from "./rate-limit";
import type { RateLimitInfo } from "./rate-limit";

/** Standard rate-limit response headers so integrators can self-regulate. */
export function rateLimitHeaders(info: RateLimitInfo): Record<string, string> {
  const retryAfter = Math.max(1, Math.ceil((info.resetAt - Date.now()) / 1000));
  return {
    "RateLimit-Limit": String(info.limit),
    "RateLimit-Remaining": String(info.remaining),
    "RateLimit-Reset": String(retryAfter),
    ...(info.allowed ? {} : { "Retry-After": String(retryAfter) }),
  };
}

/**
 * Stage 1/2 — a 429 that carries the standard RateLimit headers so
 * callers (and the log monitor) can tell a limit trip from any other
 * failure. Use with rateLimitInfo, not rateLimit, so the window is
 * reported. */
export function rateLimited(info: RateLimitInfo) {
  return fail("Too many requests", 429, "RATE_LIMITED", rateLimitHeaders(info));
}

/**
 * P2-3 — the client's public IP, from exactly one place. Every
 * rate-limit key, abuse strike and admin-audit ipHash in the app
 * goes through this helper (lib/abuse.ts and lib/admin.ts import
 * it; they used to carry their own copies of the same logic).
 *
 * Trust boundary: `x-real-ip` / `x-forwarded-for` are trusted
 * ONLY when the request provably came through the Vercel edge
 * network. Vercel overwrites both headers with the connecting
 * client's address and does not forward client-sent values, and
 * every request through its edge carries the platform-set
 * `x-vercel-id` (the per-request id). Both conditions must hold:
 * `VERCEL=1` proves this code runs on the platform, `x-vercel-id`
 * proves this request arrived through its edge. Any other setup
 * — local dev, self-hosted, another proxy — is untrusted: a
 * client can send a fresh `x-real-ip` per request and get a fresh
 * rate-limit bucket, so the headers are ignored entirely and the
 * caller gets "unknown" (all such clients share one bucket — a
 * stricter limit, never a looser one).
 *
 * On Vercel the behaviour is unchanged: `x-real-ip` is
 * platform-set and preferred. When it is absent, the FIRST
 * `x-forwarded-for` entry is the client — the old code took the
 * LAST entry, which on Vercel is the edge proxy's own IP, shared
 * by all users, so every client collapsed into one bucket.
 * (Vercel overwrites the header to a single client address, so
 * first == only in practice; first is still the correct read
 * for a chain written by a trusted proxy.)
 */
export function isTrustedProxyRequest(request: Request): boolean {
  const requestId = request.headers.get("x-vercel-id")?.trim();
  return process.env.VERCEL === "1" && Boolean(requestId);
}

export function clientIp(request: Request): string {
  if (!isTrustedProxyRequest(request)) return "unknown";
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return forwarded?.[0] ?? "unknown";
}

export function clientKey(request: Request, scope: string): string {
  return `${scope}:${clientIp(request)}`;
}
