import type { Metadata } from "next";
import DiscordLink from "@/components/DiscordLink";
import { NO_DOCS_BIOMETRICS_CAP } from "@/lib/copy";
import { pageMeta } from "@/lib/page-meta";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Link Discord",
    description: "Link your Spiral Pass to your Discord account and claim the Verified Human role.",
    openGraph: false,
    twitter: false,
  }),
  robots: { index: false, follow: false },
};

export default function DiscordLinkPage() {
  return (
    <div className="wrap page signature-page discord-link-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral ID × Discord</span>
        <h1>One signature. <span className="accent">Role granted.</span></h1>
        <p className="lead">
          {NO_DOCS_BIOMETRICS_CAP} — your wallet history speaks for you.
        </p>
      </div>
      <section className="card discord-link-card rise rise-1">
        <DiscordLink />
      </section>
    </div>
  );
}
