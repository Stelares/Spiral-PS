import { badgeResponse } from "@/lib/badge";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ code: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { code } = await params;
  return badgeResponse(code);
}
