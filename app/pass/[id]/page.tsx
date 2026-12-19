import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import PassPageView, { passMetadata } from "@/components/PassPageView";
import { getPass, passPath } from "@/lib/pass";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return passMetadata(id);
}

/**
 * Legacy long pass links (/pass/spiral_<hash>) keep working: they redirect
 * to the canonical short link (/@handle or /p/<code>). Private passes 404
 * for everyone except the owner, exactly like the short link, so the
 * redirect never reveals a private pass or its short code.
 */
export default async function LegacyPassPage({ params }: Props) {
  const { id } = await params;
  const pass = await getPass(id).catch(() => null);
  if (!pass) notFound();
  if (!pass.isPublic && !pass.demo) {
    const session = await getSession().catch(() => null);
    if (!session || !pass.ownerAddress || session.address !== pass.ownerAddress) notFound();
  }
  // Only the long legacy id redirects. Handles arrive here via the
  // /@handle rewrite and must render, never redirect to themselves.
  const canonical = passPath(pass);
  if (id.startsWith("spiral_") && canonical !== `/pass/${id}`) redirect(canonical);
  return <PassPageView idOrCode={id} />;
}
