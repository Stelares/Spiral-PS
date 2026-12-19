import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Footer from "@/components/Footer";
import Header from "@/components/Header";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import { maskAddress } from "@/lib/pass";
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
  metadataBase: new URL("https://www.spiralid.com"),
  title: { default: "Spiral ID — Prove You're Human", template: "%s — Spiral ID" },
  description: "Prove you're human in the age of AI. Proof of humanity without documents, biometrics, or personal data — and a Spiral Pass seal you can share anywhere.",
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
  openGraph: {
    title: "Spiral ID — Prove You're Human",
    description: "Proof of humanity in the age of AI — no documents, no biometrics.",
    url: "https://www.spiralid.com",
    siteName: "Spiral ID",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You're Human" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Spiral ID — Prove You're Human",
    description: "Proof of humanity in the age of AI — no documents, no biometrics.",
    images: ["https://www.spiralid.com/og.png?v=2"],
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
        <a className="skip-link" href="#main">Skip to content</a>
        <Header initialSession={headerSession} />
        <ServiceWorkerRegister />
        <main id="main">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
