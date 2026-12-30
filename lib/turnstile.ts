/**
 * Cloudflare Turnstile — server-side verification only (review §2.3).
 *
 * The widget token is worthless if trusted client-side: the server
 * verifies it with Cloudflare (`siteverify` with the secret key) and
 * checks success, hostname, action and token age itself. The secret
 * key lives in the `TURNSTILE_SECRET_KEY` env var and never appears
 * in client code; the site key (`TURNSTILE_SITE_KEY`) is public by
 * design — it is embedded in the widget — and is the only Turnstile
 * value the browser ever sees.
 *
 * What a passed check proves — and does not: a browser session passed
 * Cloudflare's checks at that moment. It does not prove the operator
 * is human and it does not prove uniqueness. The honest badge is
 * "Human check passed", never "Verified Human".
 */

export const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Hostnames a Turnstile token may come from: every host that serves
 *  the widget, listed one by one. The Turnstile widget settings must
 *  allow the same hosts. Localhost is allowed only outside production
 *  (dev/preview), never in production. */
export const HUMAN_CHECK_HOSTS = ["spiralid.com", "www.spiralid.com", "app.spiralid.com"] as const;

/** The action the widget is rendered with; siteverify echoes it back. */
export const HUMAN_CHECK_ACTION = "human-check";

/** A Turnstile token is valid for 5 minutes (Cloudflare). Tokens
 *  older than this are rejected even if Cloudflare still says yes. */
export const TURNSTILE_TOKEN_MAX_AGE_MS = 5 * 60_000;

/** Vendor call budget: a slow vendor must not hang the route. */
export const TURNSTILE_VERIFY_TIMEOUT_MS = 8_000;

/** Per-identity attempt caps (review §2.3): 5/hour, 10/day. */
export const HUMAN_CHECK_IDENTITY_HOUR_LIMIT = 5;
export const HUMAN_CHECK_IDENTITY_DAY_LIMIT = 10;

/** Both keys present = the human check can run. Either missing =
 *  fail closed (503 HUMAN_CHECK_UNAVAILABLE), never a fake pass. */
export function isHumanCheckConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY && process.env.TURNSTILE_SITE_KEY);
}

export function turnstileSiteKey(): string | null {
  return process.env.TURNSTILE_SITE_KEY || null;
}

export type TurnstileVerifyResult =
  | { ok: true; hostname: string; challengeTs: string }
  | { ok: false; error: TurnstileVerifyError };

export type TurnstileVerifyError =
  | "invalid-token"
  | "wrong-hostname"
  | "wrong-action"
  | "expired-token"
  | "vendor-error";

export interface TurnstileVerifyOptions {
  secret?: string;
  /** Injected for tests: a stubbed fetch. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  nowMs?: number;
}

interface SiteverifyResponse {
  success?: boolean;
  hostname?: string;
  action?: string;
  challenge_ts?: string;
  "error-codes"?: string[];
}

/**
 * Verifies a Turnstile token with Cloudflare and validates the
 * response. Returns only the pass/fail outcome and the hostname —
 * never the vendor's raw assessment.
 */
export async function verifyTurnstileToken(
  token: string,
  opts: TurnstileVerifyOptions = {},
): Promise<TurnstileVerifyResult> {
  const secret = opts.secret ?? process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return { ok: false, error: "vendor-error" };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowMs = opts.nowMs ?? Date.now();
  let response: Response;
  try {
    response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(TURNSTILE_VERIFY_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    // Vendor down / timeout: fail closed. The caller answers 503 and
    // no verification row is written.
    return { ok: false, error: "vendor-error" };
  }
  let body: SiteverifyResponse;
  try {
    body = (await response.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, error: "vendor-error" };
  }
  if (!response.ok || body.success !== true) {
    return { ok: false, error: "invalid-token" };
  }
  const hostname = (body.hostname ?? "").toLowerCase();
  const hostnameOk =
    (HUMAN_CHECK_HOSTS as readonly string[]).includes(hostname) ||
    (process.env.NODE_ENV !== "production" &&
      (hostname === "localhost" || hostname.endsWith(".localhost")));
  if (!hostnameOk) return { ok: false, error: "wrong-hostname" };
  if (body.action !== undefined && body.action !== HUMAN_CHECK_ACTION) {
    return { ok: false, error: "wrong-action" };
  }
  const challengeTs = body.challenge_ts ?? "";
  const challengeMs = Date.parse(challengeTs);
  if (!challengeTs || Number.isNaN(challengeMs)) {
    return { ok: false, error: "expired-token" };
  }
  if (nowMs - challengeMs > TURNSTILE_TOKEN_MAX_AGE_MS || challengeMs > nowMs + 60_000) {
    return { ok: false, error: "expired-token" };
  }
  return { ok: true, hostname, challengeTs };
}
