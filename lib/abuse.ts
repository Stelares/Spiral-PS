import { ensureSchema, getDb } from "./db";
import { sha256Scoped } from "./crypto";
import { maskSensitiveInUrl } from "./mask";

/**
 * Abuse controls for the no-wallet (social) path — and an honest note
 * on what CANNOT be done on the web.
 *
 * MAC ADDRESSES: a browser never exposes the device MAC address.
 * There is no web API for it; WebRTC used to leak local IPs and
 * modern browsers mDNS-obfuscate even those. Any product claiming to
 * "block by MAC" on a website is either lying or shipping a native
 * app with OS privileges. Spiral ID is a website, so MAC blocking is
 * impossible — and we do not pretend otherwise. The real equivalents,
 * all implemented here, are:
 *  1. Rate limit + velocity cap by IP (completed verifications per
 *     IP per day/hour). Works, with known caveats: CGNAT, schools,
 *     offices and VPNs share one public IP, so a cap can also hit
 *     innocent users behind the same NAT — and a VPN/proxy changes
 *     the IP entirely. That is why the cap counts COMPLETED social
 *     verifications (not mere attempts, which an attacker could use
 *     to exhaust a victim's budget) and why the wallet path is always
 *     available as the fallback: a real user behind a shared IP can
 *     still verify with a wallet.
 *  2. Device/browser fingerprint: a client-side hash of stable
 *     browser attributes (user agent, language, screen, timezone,
 *     platform, cores). Weak by design — it changes with updates and
 *     can be spoofed — so it is a velocity signal, never an identity.
 *     The server only accepts a 64-hex SHA-256 value and never trusts
 *     anything else in it.
 *  3. Behaviour: many distinct Discord accounts verified from the
 *     same IP / fingerprint in a short window is the farming pattern.
 *     The daily caps (3/IP/day, 3/fingerprint/day, 2/hour burst) are
 *     the tripwire. A farm that wants 100 accounts needs 34+ IPs and
 *     34+ distinct browsers — or a wallet history for each one.
 *  4. Join-wave detection: many completed social verifications in
 *     the SAME guild in a short window is the raid pattern (a wave
 *     of fresh accounts hitting one server together). The cap is
 *     per guild per hour/day, counted on completions only. Honest
 *     limit: without a Discord gateway the bot cannot see joins
 *     themselves — it sees completed verifications, which is the
 *     proxy for a wave. A blocked user can always verify with a
 *     wallet — velocity caps never block the strong path.
 *
 * IPs and fingerprints are stored only as SHA-256 hashes, in a
 * dedicated velocity table, one row per (hash, UTC day). No plaintext
 * IP is ever persisted by this layer.
 */

export const SOCIAL_IP_DAY_LIMIT = 3;
export const SOCIAL_IP_HOUR_LIMIT = 2;
export const SOCIAL_FP_DAY_LIMIT = 3;
export const SOCIAL_FP_HOUR_LIMIT = 2;
/** Completed social verifications in one guild: a burst above this
 *  in an hour (or per day) looks like a coordinated wave, not
 *  organic joins — social verification pauses for that guild until
 *  the window passes. Wallet verification is unaffected. */
export const SOCIAL_GUILD_WAVE_HOUR_LIMIT = 10;
export const SOCIAL_GUILD_WAVE_DAY_LIMIT = 50;

/** The client's public IP, same rule as lib/http clientKey: prefer
 *  x-real-ip, else the LAST x-forwarded-for entry (the one the proxy
 *  appended — the first entries are client-controllable). */
export function clientIp(request: Request): string {
  const forwarded = request.headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return request.headers.get("x-real-ip")?.trim() || forwarded?.[forwarded.length - 1] || "unknown";
}

function hashValue(scope: string, value: string): string {
  return sha256Scoped(scope, value);
}

/** A fingerprint is only accepted as a 64-hex SHA-256. Anything else
 *  is ignored (never trusted, never stored). */
export function validFingerprint(fp: unknown): string | null {
  return typeof fp === "string" && /^[0-9a-f]{64}$/.test(fp) ? fp : null;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface VelocityCheck {
  allowed: boolean;
  /** Which cap tripped, for the honest error message. */
  reason?: "ip-day" | "ip-hour" | "fingerprint-day" | "fingerprint-hour" | "guild-wave";
}

/**
 * Velocity check for a social verification, counting COMPLETED
 * verifications per IP / fingerprint. Hour buckets live in the shared
 * rate-limit store (attempts); day buckets are the velocity table
 * (completions only — see recordSocialVelocity).
 */
export async function socialVelocityBlocked(
  request: Request,
  fingerprint: string | null,
): Promise<VelocityCheck> {
  const { rateLimit } = await import("./http");
  const ip = clientIp(request);
  if (!(await rateLimit(`social-ip-hour:${ip}`, SOCIAL_IP_HOUR_LIMIT, 60 * 60_000))) {
    return { allowed: false, reason: "ip-hour" };
  }
  if (fingerprint && !(await rateLimit(`social-fp-hour:${fingerprint}`, SOCIAL_FP_HOUR_LIMIT, 60 * 60_000))) {
    return { allowed: false, reason: "fingerprint-hour" };
  }
  const db = getDb();
  if (!db) return { allowed: true };
  try {
    await ensureSchema(db);
    const day = todayUtc();
    const { rows } = await db.query<{ kind: string; count: number }>(
      `SELECT kind, count FROM v2_social_velocity
        WHERE day = $1 AND (ip_hash = $2 OR fp_hash = $3)`,
      [day, hashValue("social-ip", ip), fingerprint ? hashValue("social-fp", fingerprint) : ""],
    );
    for (const row of rows) {
      if (row.kind === "ip" && row.count >= SOCIAL_IP_DAY_LIMIT) {
        return { allowed: false, reason: "ip-day" };
      }
      if (row.kind === "fp" && row.count >= SOCIAL_FP_DAY_LIMIT) {
        return { allowed: false, reason: "fingerprint-day" };
      }
    }
    return { allowed: true };
  } catch (error) {
    // Velocity store down: fail open on the day cap (hour caps above
    // still apply) rather than blocking every social verification.
    // P2-8: log it — a silent fail-open is how a farm hides. The
    // alert follow-up is an uptime/log monitor on "[abuse]".
    console.error("[abuse] social velocity store failed (fail-open)", (error as Error)?.message ?? String(error));
    return { allowed: true };
  }
}

/** Records one COMPLETED social verification against the IP and
 *  fingerprint day-buckets. Best-effort: never fails the verification. */
export async function recordSocialVelocity(
  request: Request,
  fingerprint: string | null,
): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    await ensureSchema(db);
    const day = todayUtc();
    const ip = clientIp(request);
    await db.query(
      `INSERT INTO v2_social_velocity (day, kind, ip_hash, fp_hash, count)
       VALUES ($1, 'ip', $2, '', 1)
       ON CONFLICT (day, kind, ip_hash, fp_hash) DO UPDATE SET count = v2_social_velocity.count + 1`,
      [day, hashValue("social-ip", ip)],
    );
    if (fingerprint) {
      await db.query(
        `INSERT INTO v2_social_velocity (day, kind, ip_hash, fp_hash, count)
         VALUES ($1, 'fp', '', $2, 1)
         ON CONFLICT (day, kind, ip_hash, fp_hash) DO UPDATE SET count = v2_social_velocity.count + 1`,
        [day, hashValue("social-fp", fingerprint)],
      );
    }
  } catch (error) {
    // Best-effort only — but P2-8: log it, so a dead velocity store
    // (fail-open caps) is visible instead of silent.
    console.error("[abuse] recordSocialVelocity failed", (error as Error)?.message ?? String(error));
  }
}

export function velocityMessage(reason: NonNullable<VelocityCheck["reason"]>): string {
  switch (reason) {
    case "ip-day":
      return "Too many no-wallet verifications from this network today. Try again tomorrow, or verify with a wallet instead.";
    case "ip-hour":
      return "Too many no-wallet verifications from this network in the last hour. Wait a little, or verify with a wallet instead.";
    case "fingerprint-day":
      return "Too many no-wallet verifications from this device today. Try again tomorrow, or verify with a wallet instead.";
    case "fingerprint-hour":
      return "Too many no-wallet verifications from this device in the last hour. Wait a little, or verify with a wallet instead.";
    case "guild-wave":
      return "This server is seeing a wave of no-wallet verifications right now, so no-wallet verification is paused briefly. Try again in a little while, or verify with a wallet instead.";
  }
}

/**
 * Join-wave check for one guild: completed social verifications in
 * this guild in the current UTC hour and day. Counts completions
 * only (recordSocialGuildVelocity), so failed attempts cannot trip
 * it. Returns true when the guild is over either wave limit.
 */
export async function socialGuildWaveBlocked(guildId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await ensureSchema(db);
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const hour = now.getUTCHours();
    const { rows } = await db.query<{ hour_count: number; day_count: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN hour = $3 THEN count ELSE 0 END), 0)::int AS hour_count,
         COALESCE(SUM(count), 0)::int AS day_count
       FROM v2_social_guild_velocity WHERE guild_id = $1 AND day = $2`,
      [guildId, day, hour],
    );
    const row = rows[0];
    if (!row) return false;
    return row.hour_count >= SOCIAL_GUILD_WAVE_HOUR_LIMIT || row.day_count >= SOCIAL_GUILD_WAVE_DAY_LIMIT;
  } catch (error) {
    // Velocity store down: fail open (hour/day IP caps still apply)
    // rather than blocking every social verification. P2-8: log it.
    console.error("[abuse] social guild wave check failed (fail-open)", (error as Error)?.message ?? String(error));
    return false;
  }
}

/**
 * Stage 2 — abuse strikes (firewall-lite, code-level, free).
 *
 * Repeated authentication failures from one IP are the signature of
 * credential/key guessing and of junk traffic against signed webhooks.
 * Each failure records one strike against (kind, IP) in the shared
 * rate-limit store; once the kind's threshold is passed inside its
 * window, the endpoint answers 429 instead of 401 until the window
 * passes. Legitimate callers never trip this: real Discord/Stripe
 * send valid signatures, real integrators send valid keys, and a
 * human mistyping a secret a few times stays far below 20 strikes.
 * The strike is recorded on FAILURE only — a success never counts —
 * so an attacker cannot use it to lock a victim out (there is no
 * success-path check, and the block only changes the failure answer
 * from 401 to 429 on that same endpoint).
 *
 * Counts live in the shared store (Redis -> Postgres -> memory), so
 * strikes hold across serverless instances; IPs are hashed by the
 * store's bucket key, never persisted in plaintext here.
 */
export type AbuseKind = "api-key" | "connect-client" | "stripe-webhook" | "discord-interaction" | "human-check";

/** Shared strike window for every abuse kind: 10 minutes. */
const ABUSE_WINDOW_MS = 10 * 60_000;

const ABUSE_STRIKE_LIMITS: Record<AbuseKind, { limit: number; windowMs: number }> = {
  // Guessing a 256-bit API key or client secret is infeasible; the
  // cap bounds DB/CPU burn from a guessing loop, not key compromise.
  "api-key": { limit: 20, windowMs: ABUSE_WINDOW_MS },
  "connect-client": { limit: 20, windowMs: ABUSE_WINDOW_MS },
  // Machine senders never send a bad signature legitimately; the
  // higher cap leaves room for a misconfigured secret rotation.
  "stripe-webhook": { limit: 50, windowMs: ABUSE_WINDOW_MS },
  "discord-interaction": { limit: 50, windowMs: ABUSE_WINDOW_MS },
  // Replaying a Turnstile token is never legitimate (tokens are
  // single-use); the cap bounds the flood, the 409 is the answer.
  "human-check": { limit: 20, windowMs: ABUSE_WINDOW_MS },
};

/**
 * Records one authentication failure for this IP + kind.
 * Returns true when the IP is now over the kind's strike threshold
 * (caller should answer 429, not 401). Never throws.
 */
export async function recordAbuseStrike(
  request: Request,
  kind: AbuseKind,
): Promise<boolean> {
  try {
    const { rateLimitInfo } = await import("./rate-limit");
    const { limit, windowMs } = ABUSE_STRIKE_LIMITS[kind];
    const ip = clientIp(request);
    const info = await rateLimitInfo(`abuse-strike:${kind}:${ip}`, limit, windowMs);
    // The caller logs the block (logAbuse) with its own context; this
    // helper stays silent so a sustained flood logs one line per
    // blocked attempt, not two.
    return !info.allowed;
  } catch {
    return false;
  }
}

/**
 * Structured abuse log line for the log/uptime monitor to alert on.
 * JSON on one line, IP hashed, no secret or token material ever.
 * Kinds: the AbuseKind values above, plus "social-velocity-fail-open"
 * (already emitted by the social velocity checks as [abuse] lines).
 */
export function logAbuse(kind: string, request: Request, detail?: string): void {
  const ip = clientIp(request);
  const ipHash = sha256Scoped("abuse-log", ip).slice(0, 16);
  console.warn(
    JSON.stringify({
      event: "abuse",
      kind,
      ipHash,
      // P2-11 — the path can carry an identifier (/api/verify/0x…,
      // /api/verify/spiral_…): mask it like instrumentation.ts does.
      // The other logAbuse callers use fixed paths; only
      // /api/verify/[id] is parametrized with an identifier.
      path: maskSensitiveInUrl(new URL(request.url).pathname),
      ...(detail ? { detail } : {}),
      at: new Date().toISOString(),
    }),
  );
}

/** Records one COMPLETED social verification for the guild's wave
 *  buckets (current UTC hour + day). Best-effort: never fails the
 *  verification. */
export async function recordSocialGuildVelocity(guildId: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    await ensureSchema(db);
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const hour = now.getUTCHours();
    await db.query(
      `INSERT INTO v2_social_guild_velocity (guild_id, day, hour, count)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (guild_id, day, hour) DO UPDATE SET count = v2_social_guild_velocity.count + 1`,
      [guildId, day, hour],
    );
  } catch (error) {
    // Best-effort only — P2-8: log it so a dead store is visible.
    console.error("[abuse] recordSocialGuildVelocity failed", (error as Error)?.message ?? String(error));
  }
}
