"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { APP_URL, DOCS_URL, SUPPORT_URL } from "@/lib/subdomains";
import { usePathname, useRouter } from "next/navigation";

const NAV = [
  // "Spiral Pass" hides on mobile (hide: true): at 390px the row
  // (logo + nav + Sign In + Get Verified) does not fit, and the
  // link shrank and wrapped to two lines ("Spiral" / "Pass"),
  // making the header taller (mobile review 2026-12-19). The Pass
  // stays one tap away from the home hero and the footer.
  { href: "/pass", label: "Spiral Pass", hide: true },
  { href: "/verify", label: "Verify", hide: true },
  { href: "/pricing", label: "Pricing", hide: true },
  { href: DOCS_URL, label: "Docs", hide: false },
  { href: "/trust", label: "Trust", hide: true },
  { href: SUPPORT_URL, label: "Support", hide: true },
  { href: "/about", label: "About", hide: true },
  // "Create Account" is NOT in NAV: it belongs to the logged-out
  // fragment below, next to "Sign In". It used to live here, so it
  // rendered unconditionally — logged-in users saw "Create Account"
  // next to "Dashboard" on any viewport wider than 640px (hide:true
  // only hides it via CSS on small screens).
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
export default function Header({ initialSession }: { initialSession?: HeaderSession | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<HeaderSession | null | undefined>(initialSession);
  const [signingOut, setSigningOut] = useState(false);
  const skipFirstFetch = useRef(initialSession !== undefined);
  const [isAppHost] = useState(() => {
    if (typeof window === "undefined") return false;
    const host = window.location.hostname.toLowerCase();
    return host === "app.spiralid.com" || (host.startsWith("app.") && host.endsWith(".spiralid.com")) || host === "app.localhost";
  });
  const onDashboard = pathname === "/dashboard" || (isAppHost && pathname === "/");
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
    router.push("/");
    router.refresh();
  }

  return (
    <header className={onDashboard ? "site-header site-header-dash" : "site-header"}>
      <div className="site-header-inner">
        <Link className="brand" href="/" aria-label="Spiral ID — home">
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
            <Link href="/sign-in?mode=create" className="nav-hide">
              Create Account
            </Link>
          ) : null}
          {onDashboard ? (
            <span className="header-dash-label" aria-current="page">Dashboard</span>
          ) : session === undefined ? (
            <span className="skeleton header-skeleton" aria-hidden="true" />
          ) : session ? (
            <>
              <Link
                className="btn btn-primary btn-sm header-cta"
                href={dashHref}
              >
                Dashboard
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
                Sign Out
              </button>
            </>
          ) : (
            <>
              <Link className="btn btn-ghost btn-sm header-signin" href="/sign-in">
                Sign In
              </Link>
              <Link className="btn btn-primary btn-sm header-cta" href="/verify">
                Get Verified
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
