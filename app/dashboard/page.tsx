import type { Metadata } from "next";
import { redirect } from "next/navigation";
import DashboardClient from "@/components/DashboardClient";
import { pageMeta } from "@/lib/page-meta";
import { getSession } from "@/lib/session";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Dashboard",
    description: "Your Spiral ID dashboard: humanity score, Spiral Pass visibility and handle.",
    openGraph: false,
    twitter: false,
  }),
  robots: { index: false },
};

// The dashboard is personal: never serve it (or its shell) without a
// valid session. Before this guard the page rendered for everyone and
// only the client-side session fetch gated the content, so a
// logged-out visitor got HTTP 200 on app.spiralid.com with the
// dashboard title and shell — it looked like the dashboard was open
// without logging in. Unauthenticated visitors now go to /sign-in
// (the real login page — wallet, passkey, Google), which
// returns them to the dashboard after signing in. They used to be
// sent to /verify, which only offers the wallet humanity flow and
// has no passkey/Google login — a passkey-only user could
// never get in from there.
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await getSession().catch(() => null);
  if (!session) redirect("/sign-in?return=/dashboard");
  return (
    <div className="page dash-page">
      <DashboardClient />
    </div>
  );
}
