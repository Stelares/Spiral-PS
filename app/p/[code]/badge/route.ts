import { badgeResponse } from "@/lib/badge";
import { RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS, clientKey, rateLimitInfo, rateLimited } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ code: string }> }

export async function GET(request: Request, { params }: Props) {
  // Area 5: 120/min per IP — same guard as /pass/<id>/badge; both
  // URL forms share the "badge" scope so one IP cannot double the
  // budget by alternating forms. See that route for the reasoning.
  const ipRate = await rateLimitInfo(clientKey(request, "badge"), RATE_LIMIT_120_PER_MIN, RATE_LIMIT_WINDOW_1M_MS);
  if (!ipRate.allowed) return rateLimited(ipRate);
  const { code } = await params;
  return badgeResponse(code);
}
