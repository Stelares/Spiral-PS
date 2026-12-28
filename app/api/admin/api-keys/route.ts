import { NextResponse } from "next/server";
import { adminNotFoundResponse, logAdminAction, requireAdmin } from "@/lib/admin";
import { createApiKey, listAllApiKeys, revokeApiKeyById } from "@/lib/api-keys";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit, guardOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Admin: list every issued API key (prefix/label only — never a full key). */
export async function GET(request: Request) {
  // Rate limit before the 404 gate (audit 2026-12-28 §9): the gate
  // costs CPU/DB per attempt, so it must not be bombarded for free.
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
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
  // P2-1 (2026-12-28): CSRF origin check first — see guild-plan.
  const origin = guardOrigin(request);
  if (origin) return origin;
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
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
  await logAdminAction({
    identityId: session.identityId ?? "unknown",
    action: "api_key.issue",
    target: created.info.id,
    after: { name: created.info.name, prefix: created.info.prefix },
    request,
  });
  return NextResponse.json({ key: created.key, info: created.info }, { status: 201 });
}

/** Admin: revoke a key by id. Body: { id }. Revocation is immediate. */
export async function DELETE(request: Request) {
  // P2-1 (2026-12-28): DELETE is state-changing too — same guard.
  const origin = guardOrigin(request);
  if (origin) return origin;
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
  const session = await requireAdmin();
  if (!session) return adminNotFoundResponse();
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
  await logAdminAction({
    identityId: session.identityId ?? "unknown",
    action: "api_key.revoke",
    target: id,
    after: { revoked: true },
    request,
  });
  return NextResponse.json({ revoked: true });
}
