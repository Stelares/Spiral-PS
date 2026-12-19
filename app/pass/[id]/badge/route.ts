import { badgeResponse } from "@/lib/badge";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { id } = await params;
  return badgeResponse(id);
}
