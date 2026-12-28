import { discordConfigured, discordInstallUrl, getDiscordBotProfile } from "@/lib/discord";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_120_PER_MIN, clientKey, ok, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

// Bot liveness is cached 30 s in memory: the route is public and
// rate-limited at 120/min, and every call would otherwise hit the
// Discord API. The cache holds only the bot's public username and
// the probe latency — never the token.
let botCache: {
  expires: number;
  profile: { id: string; username: string; latencyMs: number } | null;
} | null = null;

/**
 * Public bot status: configured or not, the install URL when a
 * client id exists, and — when configured — a live gateway probe
 * (GET /users/@me with the bot token, audit 2026-12-28 §9) instead
 * of only "configured". Never exposes secrets.
 */
export async function GET(request: Request) {
  // Stage 2: generous per-IP bound on a public read.
  const ipRate = await rateLimitInfo(clientKey(request, "discord-status"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const configured = discordConfigured();
  let bot: { up: boolean; username: string | null; latencyMs: number | null } | null = null;
  if (configured) {
    if (!botCache || botCache.expires <= Date.now()) {
      const profile = await getDiscordBotProfile().catch(() => null);
      botCache = { expires: Date.now() + 30_000, profile };
    }
    const profile = botCache.profile;
    bot = profile
      ? { up: true, username: profile.username, latencyMs: profile.latencyMs }
      : { up: false, username: null, latencyMs: null };
  }
  return ok({
    configured,
    installUrl: discordInstallUrl(),
    bot,
  });
}
