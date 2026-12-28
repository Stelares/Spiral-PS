import { badgeResponse } from "@/lib/badge";
import { RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Props) {
  // Area 5: 120/min per IP — the badge is a public embeddable GET,
  // but every hit is 1–2 DB reads (getPass + verification state),
  // so it was an unbounded read vector. 120/min matches the other
  // public sessionless reads; embeds load once per viewer IP.
  const ipRate = await rateLimitInfo(clientKey(request, "badge"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const { id } = await params;
  return badgeResponse(id);
}
