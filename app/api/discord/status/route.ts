import { discordConfigured, discordInstallUrl } from "@/lib/discord";
import { RATE_LIMIT_WINDOW_1M_MS, RATE_LIMIT_120_PER_MIN, clientKey, ok, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Public bot status: configured or not, plus the install URL when
 *  a client id exists. Never exposes secrets. */
export async function GET(request: Request) {
  // Stage 2: generous per-IP bound on a public read.
  const ipRate = await rateLimitInfo(clientKey(request, "discord-status"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  return ok({
    configured: discordConfigured(),
    installUrl: discordInstallUrl(),
  });
}
