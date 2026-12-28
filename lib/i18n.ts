/**
 * i18n core — minimal [locale]-free routing.
 *
 * Why no next-intl and no app/[locale] segment: moving every page
 * (plus /api, the /@:handle rewrite, the subdomain proxy and the
 * /dashboard -> app.spiralid.com redirect) into a [locale] segment
 * would restructure the whole App Router tree for a site whose
 * default language stays English and whose existing URLs must keep
 * working unchanged. Instead the locale lives only in the URL
 * prefix: /pt-BR/* and /es/* are rewritten by proxy.ts to the same
 * unprefixed page, with the locale carried in the x-spiral-locale
 * request header. English has no prefix (canonical URLs unchanged);
 * /en/* redirects to the unprefixed URL. Server components read the
 * locale with getLocale() (headers()); client components receive
 * translated strings as props from their server parent.
 *
 * Locales: "en" (default), "pt-BR", "es". The dictionary type is
 * typeof en — a missing pt/es key is a typecheck error, and
 * scripts/test-i18n-coverage.ts fails the build gate on it too.
 *
 * Canonicals are locale-aware (2026-12-28): each language version
 * canonicalizes to itself, with x-default pointing at the English
 * version. Before that, every localized page canonicalized to EN
 * and Google treated PT/ES as duplicates.
 */
import type { Dictionary } from "./i18n/en";

export type { Dictionary };
export type Locale = "en" | "pt-BR" | "es";

export const LOCALES: readonly Locale[] = ["en", "pt-BR", "es"];
export const DEFAULT_LOCALE: Locale = "en";

/** BCP 47 tag used in <html lang> and hreflang: en stays "en". */
export function localeTag(locale: Locale): string {
  return locale;
}

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  "pt-BR": "Português (BR)",
  es: "Español",
};

/** Short label for the header switcher. */
export const LOCALE_SHORT: Record<Locale, string> = {
  en: "EN",
  "pt-BR": "PT",
  es: "ES",
};

export function isLocale(value: string | null | undefined): value is Locale {
  return value === "en" || value === "pt-BR" || value === "es";
}

/** "/pt-BR/pricing" -> "pt-BR"; "/pricing" -> null. */
export function localeFromPath(pathname: string): Locale | null {
  const seg = pathname.split("/")[1];
  if (seg === "pt-BR" || seg === "es" || seg === "en") return seg;
  return null;
}

/** Strip a leading /pt-BR, /es or /en segment; "/" stays "/". */
export function stripLocalePrefix(pathname: string): string {
  const loc = localeFromPath(pathname);
  if (!loc) return pathname;
  const rest = pathname.slice(loc.length + 1);
  return rest === "" ? "/" : rest;
}

/**
 * Localize a same-site path: en keeps the path as-is (canonical),
 * pt-BR/es get the prefix. External URLs, mailto: and hashes pass
 * through untouched.
 */
export function localizePath(path: string, locale: Locale): string {
  if (locale === DEFAULT_LOCALE) return path;
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  if (path.startsWith("/api/") || path === "/api") return path;
  const stripped = stripLocalePrefix(path);
  return `/${locale}${stripped === "/" ? "" : stripped}`;
}

/** hreflang alternates for a path, on a base host (default www).
 *  The canonical is the version in its own locale: en is the
 *  unprefixed URL on the base, pt-BR/es are prefixed, x-default
 *  points at en. For subdomain surfaces (docs/support/status) pass
 *  the subdomain URL as base and "/" as the path — the alternates
 *  then live on the subdomain and self-reference, instead of
 *  pointing at www URLs that canonicalize away to the subdomain. */
export function hreflangAlternates(canonicalPath: string, base = "https://www.spiralid.com"): Record<string, string> {
  return {
    en: `${base}${canonicalPath}`,
    "pt-BR": `${base}/pt-BR${canonicalPath === "/" ? "" : canonicalPath}`,
    es: `${base}/es${canonicalPath === "/" ? "" : canonicalPath}`,
    "x-default": `${base}${canonicalPath}`,
  };
}

/** Localized canonical URL for a same-site path on a base host
 *  (default www): en keeps the path as-is, pt-BR/es get the
 *  prefix. For a subdomain surface pass its URL as base and "/"
 *  as the path. */
export function localizedCanonicalUrl(path: string, locale: Locale, base = "https://www.spiralid.com"): string {
  if (locale === DEFAULT_LOCALE) return `${base}${path}`;
  return `${base}/${locale}${path === "/" ? "" : path}`;
}
