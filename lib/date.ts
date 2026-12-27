/**
 * Short date formatting, shared by server code. Format: "Dec 19, 2026"
 * (en-US, short month, UTC) — the format previously copied inline in
 * routes and components. Callers that need a different locale, a long
 * month, or local time should NOT reuse this helper; they need their
 * own formatter (e.g. components/VerifyFlow.tsx uses a variant
 * without timeZone — intentionally different, kept as-is).
 */
export function formatDateShort(value: Date | string | number): string {
  return new Date(value).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Same short date, in the visitor's locale ("pt-BR" / "es" get their
 * own short month names; anything else falls back to en-US). Used by
 * the translated pass/explorer surfaces; the English-only callers
 * keep formatDateShort above.
 */
export function formatDateShortForLocale(
  value: Date | string | number,
  locale: string,
): string {
  const tag = locale === "pt-BR" || locale === "es" ? locale : "en-US";
  return new Date(value).toLocaleDateString(tag, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
