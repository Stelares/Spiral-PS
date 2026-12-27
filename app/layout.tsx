import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Footer from "@/components/Footer";
import Header from "@/components/Header";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import { NO_DOCS_BIOMETRICS } from "@/lib/copy";
import { pageMeta } from "@/lib/page-meta";
import { maskAddress, SITE_URL } from "@/lib/pass";
import { getSession } from "@/lib/session";
import "./globals.css";
import "./globals-part2.css";
import "./mobile-overflow.css";
import "./dashboard-mobile.css";
import "./notifications.css";
import "./discord.css";
import "./pricing.css";
import "./auth.css";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Spiral ID — Prove You're Human",
    description: "Prove you're human in the age of AI. Proof of humanity without documents, biometrics, or personal data — and a Spiral Pass seal you can share anywhere.",
    ogTitle: "Spiral ID — Prove You're Human",
    ogDescription: `Proof of humanity in the age of AI — ${NO_DOCS_BIOMETRICS}.`,
    ogUrl: SITE_URL,
  }),
  metadataBase: new URL(SITE_URL),
  title: { default: "Spiral ID — Prove You're Human", template: "%s — Spiral ID" },
  // iOS home-screen app: standalone, black status bar over the black UI.
  appleWebApp: {
    capable: true,
    title: "Spiral ID",
    statusBarStyle: "black-translucent",
  },
  other: {
    // Next emits mobile-web-app-capable; older iOS Safari still reads
    // the apple- prefixed name for home-screen standalone mode.
    "apple-mobile-web-app-capable": "yes",
  },
  icons: {
    icon: [
      { url: "/favicon.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

// Per-request CSP nonce (proxy.ts) requires dynamic rendering so Next
// can stamp the nonce on the scripts/styles it emits.
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
  // Lets env(safe-area-inset-*) report the iPhone home-indicator area so
  // the dashboard bottom tab bar can sit above it instead of under it.
  viewportFit: "cover",
};

// Structured data (audit 2026-12-26 §7.3): Organization + WebSite
// only — real site name and URL, no invented fields (no social
// profiles, no founding date, no contact point beyond what the
// site already publishes). The script type is application/ld+json,
// not JavaScript, so the nonce CSP does not block it.
const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "Spiral ID",
      url: SITE_URL,
      logo: `${SITE_URL}/logo.png`,
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "Spiral ID",
      inLanguage: "en",
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The header is session-aware: render its first paint from the
  // server session instead of an empty pill that flips to the real
  // buttons after hydration (mobile review 2026-12-19). Anonymous
  // visits cost nothing (no cookie → null, no DB read); signed-in
  // visits reuse the check the header's client fetch already did.
  // Only the masked wallet is passed — never the full address.
  const session = await getSession().catch(() => null);
  const headerSession = session
    ? { maskedWallet: maskAddress(session.address) }
    : null;
  return (
    <html lang="en">
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
        />
        <a className="skip-link" href="#main">Skip to content</a>
        <Header initialSession={headerSession} />
        <ServiceWorkerRegister />
        <main id="main">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
