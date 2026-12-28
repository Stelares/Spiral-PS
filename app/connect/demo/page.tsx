import type { Metadata } from "next";
import ConnectDemo from "@/components/ConnectDemo";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return {
    ...pageMeta({
      title: dict.connectDemo.metaTitle,
      description: dict.connectDemo.metaDescription,
      canonical: localizePath("/connect/demo", locale),
      openGraph: false,
      twitter: false,
      // No hreflang (F7): this page is noindex — alternates would
      // contradict it.
    }),
    robots: { index: false, follow: false },
  };
}

/**
 * Spiral Connect demo page (dev/test only). The only interactive
 * elements are the exactly two buttons in ConnectDemo. "Continue
 * with Spiral ID" runs the real flow for the public demo client
 * `spiral-demo`; Google remains an integrator placeholder.
 */
export default async function ConnectDemoPage() {
  const dict = await getDictionary();
  const d = dict.connectDemo;
  return (
    <div className="wrap page signature-page connect-demo-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
        </h1>
        <p className="lead">
          {d.leadA}
          <code>{d.leadClient}</code>
          {d.leadB}
        </p>
      </div>

      <ConnectDemo dict={dict} />

      <div className="card connect-demo-explainer">
        <h2>{d.howTitle}</h2>
        <ol>
          {d.steps.map((step) => (
            <li key={step.title}>
              <strong>{step.title}</strong> {step.text}
            </li>
          ))}
        </ol>
        <p>{d.googlePara}</p>
      </div>
    </div>
  );
}
