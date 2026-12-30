const BASE = "http://local.invalid";

/**
 * The one check for "send the user back to `value`": a path on this
 * site, or undefined. Parsed the way a browser parses it. `//` is
 * refused anywhere in the path: a locale prefix may be stripped later.
 * No server imports: client components use it too.
 */
export function safeLocalPath(value: string | null | undefined): string | undefined {
  if (!value || !value.startsWith("/") || /[\\\u0000-\u0020\u007f]/.test(value)) return undefined;
  if (!URL.canParse(value, BASE)) return undefined;
  const url = new URL(value, BASE);
  if (url.origin !== BASE || url.pathname.includes("//")) return undefined;
  // Never bounce into an API route.
  if (/^\/(?:(?:pt-BR|es|en)\/)?api(?:\/|$)/i.test(url.pathname)) return undefined;
  return `${url.pathname}${url.search}${url.hash}`;
}
