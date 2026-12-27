/**
 * Server-only i18n helpers. Kept in a separate module because
 * lib/i18n.ts is also imported by client components (Header,
 * LanguageSwitcher), and next/headers cannot be imported there.
 */
import { headers } from "next/headers";
import { DEFAULT_LOCALE, isLocale, type Dictionary, type Locale } from "./i18n";
import { en } from "./i18n/en";
import { ptBR } from "./i18n/pt-BR";
import { es } from "./i18n/es";

const DICTS: Record<Locale, Dictionary> = { en, "pt-BR": ptBR, es };

/** Locale carried by proxy.ts in the x-spiral-locale request header. */
export async function getLocale(): Promise<Locale> {
  const h = await headers();
  const value = h.get("x-spiral-locale");
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

export async function getDictionary(locale?: Locale): Promise<Dictionary> {
  const loc = locale ?? (await getLocale());
  return DICTS[loc];
}
