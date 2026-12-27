import { NextResponse, type NextRequest } from "next/server";

/**
 * Discoverable sign-in URL.
 *
 * The real auth page lives at /auth/sign-in, but independent
 * verification (2026-12-18) proved nobody could find it: the header
 * had no Sign In link and /sign-in — the URL every visitor tries
 * first — returned 404. This alias redirects (307, query preserved)
 * to the real page so /sign-in, /sign-in?mode=create and
 * /sign-in?return=/dashboard all work.
 */
export function GET(request: NextRequest) {
  const url = new URL("/auth/sign-in", request.url);
  url.search = request.nextUrl.search;
  // Keep the visitor in their locale: /pt-BR/sign-in -> /pt-BR/auth/sign-in.
  const locale = request.headers.get("x-spiral-locale");
  if (locale === "pt-BR" || locale === "es") url.pathname = `/${locale}/auth/sign-in`;
  return NextResponse.redirect(url, 307);
}
