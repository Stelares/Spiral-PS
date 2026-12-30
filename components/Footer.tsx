import Image from "next/image";
import Link from "next/link";
import LanguageLinks from "@/components/LanguageLinks";
import { DEFAULT_LOCALE, localizePath, type Dictionary, type Locale } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";
import { APP_URL, DOCS_URL, STATUS_URL, SUPPORT_URL } from "@/lib/subdomains";

export default function Footer({
  locale = DEFAULT_LOCALE,
  dict = en,
}: {
  locale?: Locale;
  dict?: Dictionary;
}) {
  const L = (path: string) => localizePath(path, locale);
  const COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
    {
      title: dict.footer.product,
      links: [
        { href: L("/verify"), label: dict.footer.getVerified },
        { href: L("/sign-in"), label: dict.footer.signIn },
        { href: L("/sign-in?mode=create"), label: dict.footer.createAccount },
        { href: L("/pass"), label: dict.footer.spiralPass },
        { href: L("/discord"), label: dict.footer.discordBot },
        { href: L("/pricing"), label: dict.footer.pricing },
        { href: L("/@demo"), label: dict.footer.demoPass },
        { href: APP_URL, label: dict.footer.dashboard },
      ],
    },
    {
      title: dict.footer.developers,
      links: [
        { href: DOCS_URL, label: dict.footer.documentation },
        { href: `${DOCS_URL}/#quick-start`, label: dict.footer.quickStart },
        { href: `${DOCS_URL}/#api-reference`, label: dict.footer.apiReference },
      ],
    },
    {
      title: dict.footer.company,
      links: [
        { href: L("/about"), label: dict.footer.about },
        { href: L("/transparency"), label: dict.footer.transparency },
        { href: SUPPORT_URL, label: dict.footer.support },
        { href: STATUS_URL, label: dict.footer.status },
        { href: L("/trust"), label: dict.footer.trustSafety },
        { href: "https://x.com/DevSpiralid", label: "X" },
      ],
    },
    {
      title: dict.footer.legal,
      links: [
        { href: L("/terms"), label: dict.footer.terms },
        { href: L("/privacy"), label: dict.footer.privacy },
        { href: "mailto:privacy@spiralid.com", label: "privacy@spiralid.com" },
        { href: "mailto:legal@spiralid.com", label: "legal@spiralid.com" },
      ],
    },
  ];

  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link className="brand" href={L("/")} aria-label={dict.footer.homeAria}>
              <Image src="/favicon.png" alt="" width={30} height={30} />
              <span>Spiral ID</span>
            </Link>
            <p>{dict.footer.tagline}</p>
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
          <span>{dict.footer.rights}</span>
          <LanguageLinks locale={locale} label={dict.footer.language} />
          <span className="mono">{dict.footer.tag}</span>
        </div>
      </div>
    </footer>
  );
}
