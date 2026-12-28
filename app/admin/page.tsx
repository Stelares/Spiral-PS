import type { Metadata } from "next";
import { notFound } from "next/navigation";
import AdminClient from "@/components/AdminClient";
import { getUsageCounts, listAdminAudit, requireAdmin } from "@/lib/admin";
import { listAllApiKeys } from "@/lib/api-keys";
import { pageMeta } from "@/lib/page-meta";
import { listGuildPlans } from "@/lib/plans";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Admin",
    description: "Spiral ID owner admin panel: guild plans, API keys and usage counts.",
    openGraph: false,
    twitter: false,
  }),
  robots: { index: false },
};

// Owner-only: everyone else gets the site's 404, never a hint the
// panel exists. See lib/admin.ts.
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await requireAdmin();
  if (!session) notFound();
  const [plans, keys, usage, audit] = await Promise.all([
    listGuildPlans(),
    listAllApiKeys(),
    getUsageCounts(),
    listAdminAudit(50),
  ]);
  return (
    <div className="wrap page">
      <AdminClient initialPlans={plans} initialKeys={keys} usage={usage} initialAudit={audit} />
    </div>
  );
}
