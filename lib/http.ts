import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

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
  const code = (error as { code?: string }).code;
  if (code === "23505") return fail("That handle is already taken", 409, "CONFLICT");
  console.error("[api]", error);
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
 *  path. Removal date: 2027-06-18. Until then it keeps working, but
 *  every process logs one warning while it is configured so the
 *  removal is not a surprise. */
export const LEGACY_API_KEY_REMOVAL_DATE = "2027-06-18";
let legacyApiKeyWarned = false;

/** Optional platform API key (SPIRALID_API_KEY). Public verification works
 *  without it, rate-limited; the key only raises trust for integrations. */
export function hasApiKey(request: Request): boolean {
  const configured = process.env.SPIRALID_API_KEY;
  if (!configured) return false;
  if (!legacyApiKeyWarned) {
    legacyApiKeyWarned = true;
    console.warn(
      `[auth] SPIRALID_API_KEY is deprecated and will be removed on ${LEGACY_API_KEY_REMOVAL_DATE}. ` +
        "Migrate integrations to spiral_live_ API keys (dashboard Developers panel).",
    );
  }
  const given = request.headers.get("x-api-key") || request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(configured).digest();
  return timingSafeEqual(a, b);
}

// Shared rate limiting (Redis -> Postgres -> memory) lives in
// lib/rate-limit.ts so limits hold across serverless instances.
export { rateLimit, rateLimitInfo, type RateLimitInfo } from "./rate-limit";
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

export function clientKey(request: Request, scope: string): string {
  // Prefer the platform-set x-real-ip; the first x-forwarded-for entry
  // is client-controllable, the last one is appended by the proxy.
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  const ip = request.headers.get("x-real-ip")?.trim() || forwarded?.[forwarded.length - 1] || "unknown";
  return `${scope}:${ip}`;
}
