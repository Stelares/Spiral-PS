"use client";

import type { MouseEvent } from "react";
import { LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n";
import { LOCALE_PARAM } from "@/lib/locale-preference";

/**
 * Footer language choice. Plain links, not next/link: following one
 * sets the choice (proxy.ts), so it must never be prefetched. The
 * query-only href keeps the current page without JavaScript; the
 * click handler also keeps the page's own query and hash, such as a
 * Discord link code.
 */
export default function LanguageLinks({ locale, label }: { locale: Locale; label: string }) {
  function choose(event: MouseEvent<HTMLAnchorElement>, next: Locale) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(window.location.href);
    url.searchParams.set(LOCALE_PARAM, next);
    window.location.assign(url);
  }
  return (
    <nav className="footer-lang" aria-label={label}>
      {LOCALES.map((item) => (
        <a
          key={item}
          href={`?${LOCALE_PARAM}=${item}`}
          lang={item}
          hrefLang={item}
          rel="nofollow"
          aria-current={item === locale ? "true" : undefined}
          onClick={(event) => choose(event, item)}
        >
          {LOCALE_LABELS[item]}
        </a>
      ))}
    </nav>
  );
}
