"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  LOCALES,
  LOCALE_LABELS,
  LOCALE_SHORT,
  localizePath,
  stripLocalePrefix,
  type Locale,
} from "@/lib/i18n";

/**
 * Language switcher.
 *
 * Header ("menu" variant): one compact button — globe + current
 * language — opening a dropdown with the languages stacked one
 * under the other. The old inline "EN · PT · ES" row crowded the
 * header on mobile ("ficou um do lado do outro").
 *
 * Footer ("inline" variant): the plain text list, which has room
 * there. The choice is remembered in the `spiral-locale` cookie
 * (proxy.ts redirects a fresh visit back to the chosen language).
 */
const COOKIE = "spiral-locale";

/**
 * Remember the choice for a year — including English. Deleting the
 * cookie on "en" used to let the IP detection bounce an explicit
 * English choice back to pt-BR/es on the next fresh visit.
 */
function rememberLocale(locale: Locale) {
  document.cookie = `${COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`;
}

function GlobeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4">
      <path d="m4.5 12.5 5 5 10-11" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function LanguageSwitcher({
  locale,
  variant = "menu",
}: {
  locale: Locale;
  variant?: "menu" | "inline";
}) {
  const pathname = usePathname() ?? "/";
  const base = stripLocalePrefix(pathname);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const router = useRouter();

  // Warm the switch: prefetch this page in the other languages on
  // mount, so tapping one is instant instead of a cold server
  // render (~0.9s). The proxy's locale matcher entries let these
  // prefetches through (they used to 404).
  useEffect(() => {
    for (const loc of LOCALES) {
      if (loc !== locale) router.prefetch(localizePath(base, loc));
    }
  }, [base, locale, router]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open ]);

  if (variant === "inline") {
    return (
      <span className="lang-switcher" role="group" aria-label="Language">
        {LOCALES.map((loc, i) => (
          <span key={loc}>
            {i > 0 ? <span aria-hidden="true"> · </span> : null}
            {loc === locale ? (
              <span aria-current="true" title={LOCALE_LABELS[loc]}>
                {LOCALE_SHORT[loc]}
              </span>
            ) : (
              <Link
                href={localizePath(base, loc)}
                hrefLang={loc}
                lang={loc}
                title={LOCALE_LABELS[loc]}
                onClick={() => rememberLocale(loc)}
              >
                {LOCALE_SHORT[loc]}
              </Link>
            )}
          </span>
        ))}
      </span>
    );
  }

  return (
    <span className="lang-switcher lang-menu" ref={rootRef}>
      <button
        type="button"
        className="lang-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Language: ${LOCALE_LABELS[locale]}`}
        onClick={() => setOpen((v) => !v)}
      >
        <GlobeIcon />
        <span>{LOCALE_SHORT[locale]}</span>
        <svg
          aria-hidden="true"
          className={open ? "lang-chevron open" : "lang-chevron"}
          viewBox="0 0 24 24"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
        >
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <span className="lang-panel" role="menu" aria-label="Language">
          {LOCALES.map((loc) => (
            <Link
              key={loc}
              role="menuitem"
              className={loc === locale ? "lang-item current" : "lang-item"}
              href={localizePath(base, loc)}
              hrefLang={loc}
              lang={loc}
              aria-current={loc === locale ? "true" : undefined}
              onClick={() => {
                rememberLocale(loc);
                setOpen(false);
              }}
            >
              <span>{LOCALE_LABELS[loc]}</span>
              <span className="lang-item-code">{LOCALE_SHORT[loc]}</span>
              {loc === locale ? <CheckIcon /> : null}
            </Link>
          ))}
        </span>
      ) : null}
    </span>
  );
}
