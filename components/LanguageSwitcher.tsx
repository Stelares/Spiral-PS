"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LOCALES,
  LOCALE_LABELS,
  LOCALE_SHORT,
  localizePath,
  stripLocalePrefix,
  type Locale,
} from "@/lib/i18n";

/**
 * Language switcher: links to the same page in each locale.
 * English is the unprefixed canonical URL; pt-BR/es get the prefix.
 * The current locale renders as plain text (aria-current) instead
 * of a link to itself.
 */
export default function LanguageSwitcher({ locale }: { locale: Locale }) {
  const pathname = usePathname() ?? "/";
  const base = stripLocalePrefix(pathname);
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
            <Link href={localizePath(base, loc)} hrefLang={loc} lang={loc} title={LOCALE_LABELS[loc]}>
              {LOCALE_SHORT[loc]}
            </Link>
          )}
        </span>
      ))}
    </span>
  );
}
