import Image from "next/image";
import Link from "next/link";
import { NO_DOCS_BIOMETRICS } from "@/lib/copy";
import { APP_URL, DOCS_URL, STATUS_URL, SUPPORT_URL } from "@/lib/subdomains";

const COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/verify", label: "Get Verified" },
      { href: "/sign-in", label: "Sign In" },
      { href: "/sign-in?mode=create", label: "Create Account" },
      { href: "/pass", label: "Spiral Pass" },
      { href: "/discord", label: "Discord Bot" },
      { href: "/pricing", label: "Pricing" },
      { href: "/@demo", label: "Demo Pass" },
      { href: APP_URL, label: "Dashboard" },
    ],
  },
  {
    title: "Developers",
    links: [
      { href: DOCS_URL, label: "Documentation" },
      { href: `${DOCS_URL}/#quick-start`, label: "Quick Start" },
      { href: `${DOCS_URL}/#api-reference`, label: "API Reference" },
      { href: "https://github.com/Spiral-ID", label: "GitHub" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/about", label: "About" },
      { href: "/transparency", label: "Transparency" },
      { href: SUPPORT_URL, label: "Support" },
      { href: STATUS_URL, label: "Status" },
      { href: "/trust", label: "Trust & Safety" },
      { href: "https://x.com/DevSpiralid", label: "X" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/terms", label: "Terms of Service" },
      { href: "/privacy", label: "Privacy Policy" },
      { href: "mailto:privacy@spiralid.com", label: "privacy@spiralid.com" },
      { href: "mailto:legal@spiralid.com", label: "legal@spiralid.com" },
    ],
  },
];

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link className="brand" href="/" aria-label="Spiral ID — home">
              <Image src="/favicon.png" alt="" width={30} height={30} />
              <span>Spiral ID</span>
            </Link>
            <p>
              Proof of humanity for the age of AI. Prove you&apos;re human —
              {NO_DOCS_BIOMETRICS}, no personal data.
            </p>
          </div>
          {COLUMNS.map((col) => (
            <nav className="footer-col" key={col.title} aria-label={col.title}>
              <p className="footer-col-title">{col.title}</p>
              <ul>
                {col.links.map((link) => (
                  <li key={link.label}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="footer-bottom">
          <span>© 2026 Spiral ID. All rights reserved.</span>
          <span className="mono">spiralid.com — Verified Human</span>
        </div>
      </div>
    </footer>
  );
}
