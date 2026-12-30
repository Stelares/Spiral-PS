/**
 * The visitor's explicit language choice, and which paths have a
 * language at all. Pure helpers for proxy.ts, kept free of imports
 * beyond lib/i18n so the proxy bundle stays small.
 *
 * The choice is made with `?lang=<locale>` on any page (the footer
 * links) or by opening an /en/* URL. A /pt-BR/* or /es/* URL is NOT
 * treated as a choice: the country redirect sends visitors there on
 * its own, so it says nothing about what they asked for.
 */
import { isLocale, stripLocalePrefix, type Locale } from "./i18n";

// Not "spiral-locale": a removed selector left cookies with that name
// in visitors' browsers, and those must not come back to life.
export const LOCALE_COOKIE = "spiral-lang";
export const LOCALE_PARAM = "lang";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Shared across the spiralid.com hosts, so a choice made on www also
 * holds on app/docs/support/status. A host-only cookie would leave
 * each subdomain guessing again. Other hosts (localhost, previews)
 * keep a host-only cookie: browsers drop a foreign Domain.
 */
export function localeCookieOptions(hostname: string, secure: boolean) {
  const shared = hostname === "spiralid.com" || hostname.endsWith(".spiralid.com");
  return {
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    sameSite: "lax" as const,
    httpOnly: true,
    secure,
    ...(shared ? { domain: ".spiralid.com" } : {}),
  };
}

/**
 * Files, not pages: they have no translated version, and a redirect
 * breaks some of their clients (browsers refuse a redirected service
 * worker; key fetchers may not follow redirects). Handles cannot
 * contain a dot, so an extension never belongs to a pass URL.
 */
export function isFilePath(pathname: string): boolean {
  return pathname.startsWith("/.well-known/") || /\.[a-z0-9]+$/i.test(pathname);
}

/**
 * If this URL carries an explicit choice, the choice and the URL to
 * land on: same page, in the chosen language, without the parameter.
 */
export function explicitLocaleChoice(url: URL): { locale: Locale; target: URL } | null {
  const param = url.searchParams.get(LOCALE_PARAM);
  const viaPrefix = url.pathname === "/en" || url.pathname.startsWith("/en/");
  const locale = isLocale(param) ? param : viaPrefix ? "en" : null;
  if (!locale) return null;
  const target = new URL(url);
  target.searchParams.delete(LOCALE_PARAM);
  // Collapse leading slashes: "/en//host" must not become "//host",
  // which a browser reads as another site.
  const page = stripLocalePrefix(url.pathname).replace(/^\/+/, "/");
  target.pathname = locale === "en" ? page : `/${locale}${page === "/" ? "" : page}`;
  return { locale, target };
}
