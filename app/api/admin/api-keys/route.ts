import { NextResponse } from "next/server";
import { adminNotFoundResponse, requireAdmin } from "@/lib/admin";
import { createApiKey, listAllApiKeys, revokeApiKeyById } from "@/lib/api-keys";

export const dynamic = "force-dynamic";

/** Admin: list every issued API key (prefix/label only — never a full key). */
export async function GET() {
  if (!(await requireAdmin())) return adminNotFoundResponse();
  const keys = await listAllApiKeys();
  if (!keys) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  return NextResponse.json({ keys });
}

/**
 * Admin: issue a new API key. Body: { name }.
 * Reuses the existing issuance in lib/api-keys.ts (same format,
 * same HMAC-SHA256 hash storage). The full key is returned exactly
 * once, in this response — it is never stored and never shown again.
 * Keys are owned by a wallet address, so the admin session must
 * carry one (sign in with a wallet-linked session).
 */
export async function POST(request: Request) {
  const session = await requireAdmin();
  if (!session) return adminNotFoundResponse();
  if (!session.address) {
    return NextResponse.json(
      { error: "Sign in with a wallet-linked session to issue keys — API keys are owned by a wallet address." },
      { status: 400 },
    );
  }
  const body: unknown = await request.json().catch(() => null);
  const name = typeof (body as Record<string, unknown> | null)?.name === "string"
    ? ((body as Record<string, unknown>).name as string).trim()
    : "";
  if (!name) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }
  const created = await createApiKey(session.address, name);
  if (created === null) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  if (created === "limit") {
    return NextResponse.json(
      { error: "Active key limit reached (10 per wallet address)." },
      { status: 400 },
    );
  }
  return NextResponse.json({ key: created.key, info: created.info }, { status: 201 });
}

/** Admin: revoke a key by id. Body: { id }. Revocation is immediate. */
export async function DELETE(request: Request) {
  if (!(await requireAdmin())) return adminNotFoundResponse();
  const body: unknown = await request.json().catch(() => null);
  const id = typeof (body as Record<string, unknown> | null)?.id === "string"
    ? ((body as Record<string, unknown>).id as string)
    : "";
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  const revoked = await revokeApiKeyById(id);
  if (revoked === null) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  if (!revoked) {
    return NextResponse.json({ error: "Key not found or already revoked" }, { status: 404 });
  }
  return NextResponse.json({ revoked: true });
}
