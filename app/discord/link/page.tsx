import type { Metadata } from "next";
import DiscordLink from "@/components/DiscordLink";

export const metadata: Metadata = {
  title: "Link Discord",
  robots: { index: false, follow: false },
  description: "Link your Spiral Pass to your Discord account and claim the Verified Human role.",
};

export default function DiscordLinkPage() {
  return (
    <div className="wrap page signature-page discord-link-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral ID × Discord</span>
        <h1>One signature. <span className="accent">Role granted.</span></h1>
        <p className="lead">
          No documents, no biometrics — your wallet history speaks for you.
        </p>
      </div>
      <section className="card discord-link-card rise rise-1">
        <DiscordLink />
      </section>
    </div>
  );
}
