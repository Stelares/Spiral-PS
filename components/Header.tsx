"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { APP_URL, DOCS_URL, SUPPORT_URL } from "@/lib/subdomains";
import { usePathname, useRouter } from "next/navigation";
import { DEFAULT_LOCALE, localizePath, type Dictionary, type Locale } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

// Nav labels come from the dictionary (props from the root layout).
// "Spiral Pass" hides on mobile (hide: true): at 390px the row
// (logo + nav + Sign In + Get Verified) does not fit, and the link
// shrank and wrapped to two lines, making the header taller
// (mobile review 2026-12-19). The Pass stays one tap away from the
// home hero and the footer. "Create Account" is NOT in NAV: it
// belongs to the logged-out fragment below, next to "Sign In".
// Docs joined the hidden set 2026-12-27: with the language button,
// the logged-in row (Docs + Dashboard + Sign Out + globe) overflowed
// 390px and the flex shrink crushed the brand logo to a sliver.
const NAV_ITEMS = (d: Dictionary) => [
  { href: "/pass", label: d.header.navPass, hide: true },
  { href: "/verify", label: d.header.navVerify, hide: true },
  { href: "/pricing", label: d.header.navPricing, hide: true },
  { href: DOCS_URL, label: d.header.navDocs, hide: true },
  { href: "/trust", label: d.header.navTrust, hide: true },
  { href: SUPPORT_URL, label: d.header.navSupport, hide: true },
  { href: "/about", label: d.header.navAbout, hide: true },
] as const;


interface HeaderSession {
  maskedWallet: string | null;
  passPath?: string | null;
  isVerified?: boolean;
}

/**
 * Session-aware site header.
 * Logged out: public nav + "Sign In" and "Create Account" links and the
 * "Get Verified" CTA. Get Verified is the humanity flow (wallet);
 * Sign In / Create Account is the identity flow (passkey, Google,
 * wallet) — the two are separate on purpose.
 * Logged in: Dashboard highlighted, masked wallet chip and Sign Out.
 * On /dashboard the header stays slim (brand + public links) because the
 * dashboard sidebar carries wallet, sections and Sign Out.
 * While the session loads, a neutral skeleton avoids flashing the wrong state.
 *
 * `initialSession` comes from the server layout (getSession): the
 * first paint already renders the true state, so there is no empty
 * black pill while /api/auth/me loads (mobile review 2026-12-19).
 * When it is undefined (layout could not read the session), the
 * client fetch below runs on mount exactly as before. Later
 * navigations still refresh from /api/auth/me, so a login/logout
 * is never stuck showing the first-paint state.
 */
export default function Header({
  initialSession,
  locale = DEFAULT_LOCALE,
  dict = en,
}: {
  initialSession?: HeaderSession | null;
  locale?: Locale;
  dict?: Dictionary;
}) {
  const L = (path: string) => localizePath(path, locale);
  const NAV = NAV_ITEMS(dict).map((item) => ({
    ...item,
    href: item.href.startsWith("http") ? item.href : L(item.href),
  }));
  const pathname = usePathname();
  // The dashboard URL carries a locale prefix on the app host
  // (app.spiralid.com/pt-BR/ rewrites to /dashboard, browser path
  // stays prefixed) and on www (/pt-BR/dashboard): strip it before
  // the dashboard check, or the site header never gets the dash
  // class, the mobile hide rule never fires, and the page shows two
  // headers (site header + the dashboard's own mobile top bar).
  const unprefixedPath = pathname.replace(/^\/(pt-BR|es|en)(?=\/|$)/, "") || "/";
  const router = useRouter();
  const [session, setSession] = useState<HeaderSession | null | undefined>(initialSession);
  const [signingOut, setSigningOut] = useState(false);
  const skipFirstFetch = useRef(initialSession !== undefined);
  const [isAppHost] = useState(() => {
    if (typeof window === "undefined") return false;
    const host = window.location.hostname.toLowerCase();
    return host === "app.spiralid.com" || (host.startsWith("app.") && host.endsWith(".spiralid.com")) || host === "app.localhost";
  });
  const onDashboard = unprefixedPath === "/dashboard" || (isAppHost && unprefixedPath === "/");
  // /admin uses the dashboard shell (sidebar + mobile top bar +
  // bottom tab bar), so the site header hides on mobile the same
  // way. This gates only the header class — the "Dashboard" label
  // below stays dashboard-only.
  const onAdmin = unprefixedPath === "/admin";
  const dashHref = isAppHost ? "/" : APP_URL;

  useEffect(() => {
    // First paint already carries the server session: skip the
    // initial fetch (it only caused the empty-pill flash). Later
    // navigations still refresh, so the header never goes stale.
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    let cancelled = false;
    fetch("/api/auth/me", { signal: AbortSignal.timeout(10_000) })
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        if (!cancelled) setSession(json?.data?.session ?? null);
      })
      .catch(() => {
        if (!cancelled) setSession(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  async function signOut() {
    setSigningOut(true);
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).catch(() => null);
    setSession(null);
    setSigningOut(false);
    router.push(L("/"));
    router.refresh();
  }

  return (
    <header className={onDashboard || onAdmin ? "site-header site-header-dash" : "site-header"}>
      <div className="site-header-inner">
        <Link className="brand" href={L("/")} aria-label={dict.header.homeAria}>
          <Image src="/favicon.png" alt="" width={30} height={30} priority />
          <span>Spiral ID</span>
        </Link>
        <nav className="site-nav" aria-label="Main">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={item.hide ? "nav-hide" : undefined}
              aria-current={pathname === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
          {/* Create Account is a plain nav link, but only while logged
              out — never next to Dashboard. (See NAV comment above.) */}
          {session === null ? (
            <Link href={L("/sign-in?mode=create")} className="nav-hide">
              {dict.common.createAccount}
            </Link>
          ) : null}
          {onDashboard ? (
            <span className="header-dash-label" aria-current="page">{dict.header.dashboardLabel}</span>
          ) : session === undefined ? (
            <span className="skeleton header-skeleton" aria-hidden="true" />
          ) : session ? (
            <>
              <Link
                className="btn btn-primary btn-sm header-cta"
                href={dashHref}
              >
                {dict.common.dashboard}
              </Link>
              {session.maskedWallet ? (
                <span className="wallet-chip nav-hide" title="Signed-in wallet">
                  {session.maskedWallet}
                </span>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost btn-sm header-signout"
                disabled={signingOut}
                onClick={signOut}
              >
                {signingOut ? <span className="spinner" aria-hidden="true" /> : null}
                {dict.common.signOut}
              </button>
            </>
          ) : (
            <>
              <Link className="btn btn-ghost btn-sm header-signin" href={L("/sign-in")}>
                {dict.common.signIn}
              </Link>
              <Link className="btn btn-primary btn-sm header-cta" href={L("/verify")}>
                {dict.common.getVerified}
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
