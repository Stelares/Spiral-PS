import type { Metadata } from "next";
import { notFound } from "next/navigation";
import AdminClient from "@/components/AdminClient";
import { getUsageCounts, listAdminAudit, requireAdmin } from "@/lib/admin";
import { listAllApiKeys } from "@/lib/api-keys";
import { localizePath } from "@/lib/i18n";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { pageMeta } from "@/lib/page-meta";
import { listGuildPlans } from "@/lib/plans";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return {
    // The root layout template appends " — Spiral ID": a title that
    // already ends with it renders "Admin — Spiral ID — Spiral ID"
    // in the tab (mobile review 2026-12-19).
    ...pageMeta({
      title: dict.admin.metaTitle,
      description: dict.admin.metaDescription,
      canonical: localizePath("/admin", locale),
      openGraph: false,
      twitter: false,
      // No hreflang (F7): this page is noindex — alternates would
      // contradict it.
    }),
    robots: { index: false, follow: false },
  };
}

// Owner-only: everyone else gets the site's 404, never a hint the
// panel exists. See lib/admin.ts.
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await requireAdmin();
  if (!session) notFound();
  const [plans, keys, usage, audit, dict] = await Promise.all([
    listGuildPlans(),
    listAllApiKeys(),
    getUsageCounts(),
    listAdminAudit(50),
    getDictionary(),
  ]);
  return (
    <div className="page dash-page">
      <AdminClient initialPlans={plans} initialKeys={keys} usage={usage} initialAudit={audit} dict={dict} />
    </div>
  );
}
