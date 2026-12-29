/**
 * Copy for app/error.tsx and app/global-error.tsx. Separate from the
 * main dictionaries because error screens are client components: they
 * would otherwise put all three full dictionaries in the browser
 * bundle, and they cannot receive translated props from a server
 * parent that has just failed.
 */
import type { Locale } from "../i18n";

export const ERROR_PAGE: Record<
  Locale,
  { eyebrow: string; titleA: string; titleB: string; lead: string; retry: string; home: string; help: string }
> = {
  en: {
    eyebrow: "Error",
    titleA: "Something went ",
    titleB: "wrong.",
    lead: "This page could not be loaded. Try again in a moment.",
    retry: "Try again",
    home: "Back to home",
    help: "If it keeps happening, write to ",
  },
  "pt-BR": {
    eyebrow: "Erro",
    titleA: "Algo deu ",
    titleB: "errado.",
    lead: "Não foi possível carregar esta página. Tente de novo em instantes.",
    retry: "Tentar de novo",
    home: "Voltar ao início",
    help: "Se continuar acontecendo, escreva para ",
  },
  es: {
    eyebrow: "Error",
    titleA: "Algo salió ",
    titleB: "mal.",
    lead: "No se pudo cargar esta página. Inténtalo de nuevo en un momento.",
    retry: "Intentar de nuevo",
    home: "Volver al inicio",
    help: "Si sigue ocurriendo, escribe a ",
  },
};
