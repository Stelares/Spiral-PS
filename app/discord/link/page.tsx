import type { Metadata } from "next";
import DiscordLink from "@/components/DiscordLink";
import { getDictionary } from "@/lib/i18n-server";
import { pageMeta } from "@/lib/page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  return {
    ...pageMeta({
      title: dict.discordLink.metaTitle,
      description: dict.discordLink.metaDescription,
      openGraph: false,
      twitter: false,
    }),
    robots: { index: false, follow: false },
  };
}

export default async function DiscordLinkPage() {
  const dict = await getDictionary();
  const d = dict.discordLink;
  return (
    <div className="wrap page signature-page discord-link-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">
          {dict.common.noDocsCap}
          {d.leadB}
        </p>
      </div>
      <section className="card discord-link-card rise rise-1">
        <DiscordLink dict={dict} />
      </section>
    </div>
  );
}
