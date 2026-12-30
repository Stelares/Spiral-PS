import { NextResponse, type NextRequest } from "next/server";
import { isLocale } from "@/lib/i18n";
import { explicitLocaleChoice, isFilePath, LOCALE_COOKIE, localeCookieOptions } from "@/lib/locale-preference";

/**
 * Content-Security-Policy with a per-request nonce (no 'unsafe-inline'
 * for scripts or style elements).
 *
 * Next.js reads the nonce from the CSP request header and stamps it on
 * the scripts/styles it emits, so hydration works without inline-script
 * allowances. 'strict-dynamic' lets those nonce-trusted scripts load the
 * app chunks. Inline style *attributes* (React style props) still need
 * style-src-attr 'unsafe-inline' — they cannot execute code.
 *
 * Other security headers (HSTS, nosniff, frame denial, referrer and
 * permissions policies) stay in next.config.ts so static assets get
 * them too.
 */
/** Countries whose visitors get pt-BR / es by IP. Everyone else stays on English. */
const PT_COUNTRIES = new Set(["BR", "PT", "AO", "MZ", "CV", "ST", "GW", "TL"]);
const ES_COUNTRIES = new Set([
  "ES", "MX", "AR", "CL", "CO", "PE", "VE", "UY", "PY", "BO", "EC",
  "GT", "CU", "DO", "HN", "SV", "NI", "CR", "PA", "PR", "GQ",
]);

/**
 * The visitor's saved choice wins (lib/locale-preference.ts). Without
 * one, guess the language from the IP country (Vercel's
 * x-vercel-ip-country header), falling back to the browser's
 * Accept-Language when that header is absent. Returns null for
 * English / unknown — English is the default, no redirect.
 */
function detectLocale(request: NextRequest): "pt-BR" | "es" | null {
  const chosen = request.cookies.get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen === "en" ? null : chosen;
  const country = request.headers.get("x-vercel-ip-country")?.toUpperCase();
  if (country) {
    if (PT_COUNTRIES.has(country)) return "pt-BR";
    if (ES_COUNTRIES.has(country)) return "es";
    return null;
  }
  const accept = request.headers.get("accept-language") ?? "";
  const first = accept.split(",")[0]?.trim().toLowerCase() ?? "";
  if (first.startsWith("pt")) return "pt-BR";
  if (first.startsWith("es")) return "es";
  return null;
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  // Host comes from the Host header, not nextUrl: Next builds nextUrl
  // from the server's local address (localhost in dev), while the Host
  // header carries the real domain on Vercel and locally.
  const hostname = (request.headers.get("host") || request.nextUrl.hostname).split(":")[0].toLowerCase();
  // Subdomain -> the ONE page that lives at its root, with no
  // trailing path. Nothing else is served on that host: any other
  // page path redirects (308) to the same path on www.spiralid.com,
  // which is where that page actually lives — so no page ever leaks
  // onto the wrong subdomain. The canonical path on www keeps
  // working unchanged, and on the subdomain it redirects to the
  // clean root, so there is exactly one URL per surface.
  // api.* has no page at all: it serves only /api/* (the proxy
  // matcher skips /api/, so those never reach this code) and its
  // root redirects to the API reference on www.
  // NOT created on purpose: one subdomain per page (pass./score./
  // pricing./...) — each would be another config, cert and login
  // surface to maintain for no benefit.
  const SUBDOMAIN_ROOTS: Record<string, string> = {
    app: "/dashboard",
    docs: "/docs",
    support: "/support",
    status: "/status",
  };
  const subdomain = hostname.endsWith(".spiralid.com")
    ? hostname.slice(0, -".spiralid.com".length)
    : hostname.endsWith(".localhost")
      ? hostname.slice(0, -".localhost".length)
      : null;
  const rootPath = subdomain ? SUBDOMAIN_ROOTS[subdomain] : undefined;
  const pathname = request.nextUrl.pathname;
  // i18n: /pt-BR/* and /es/* are rewritten to the same unprefixed
  // page, with the locale in the x-spiral-locale request header
  // (lib/i18n getLocale() reads it). English is the canonical
  // unprefixed URL, so /en/* redirects to the stripped path.
  // Locale prefixes apply on www/spiralid.com/localhost AND on the
  // single-page subdomain hosts (app, docs, support, status): the
  // subdomain's own page is the only thing that exists under a
  // prefix there — /pt-BR/ on app.spiralid.com rewrites to
  // /dashboard with the locale, /pt-BR/ on docs.spiralid.com to
  // /docs, and so on. Any other prefixed path on a subdomain host
  // still 308s to www with the prefix kept (the page lives there).
  // ("www" is not a single-page host — SUBDOMAIN_ROOTS has no entry
  // for it — so it counts as a locale host, not a subdomain host.
  // The old `!subdomain` guard excluded www and the locale URLs
  // 404'd in production while working on preview, whose hostname
  // has no subdomain at all.)
  const isLocaleHost = !subdomain || subdomain === "www";
  const isSinglePageHost = Boolean(rootPath);
  const localeSeg = pathname.split("/")[1];
  const isLocalePrefix = localeSeg === "pt-BR" || localeSeg === "es" || localeSeg === "en";
  // An explicit language choice is remembered, then lands on the
  // clean URL. 307 + no-store, never 308: a permanently cached
  // redirect would skip this code and lose the choice.
  if (request.method === "GET" && (isLocaleHost || isSinglePageHost) && !isFilePath(pathname)) {
    const choice = explicitLocaleChoice(new URL(request.url));
    if (choice) {
      const response = NextResponse.redirect(choice.target, 307);
      response.headers.set("Cache-Control", "no-store");
      response.cookies.set(LOCALE_COOKIE, choice.locale, localeCookieOptions(hostname, !isDev));
      return response;
    }
  }
  let localeRewrite: string | null = null;
  let locale: string | null = null;
  if (isLocalePrefix && (isLocaleHost || isSinglePageHost)) {
    const stripped = pathname.slice(localeSeg.length + 1) || "/";
    if (localeSeg === "en") {
      const target = new URL(request.url);
      // One leading slash only: "//host" would read as another site.
      target.pathname = stripped.replace(/^\/+/, "/");
      return NextResponse.redirect(target, 308);
    }
    if (isSinglePageHost) {
      if (stripped === "/" || stripped === rootPath) {
        localeRewrite = rootPath as string;
        locale = localeSeg;
      } else {
        // Not this host's page: same rule as any other non-root path
        // on a subdomain — off to www, prefix kept.
        const target = new URL(request.url);
        target.protocol = "https:";
        target.host = "www.spiralid.com";
        target.port = "";
        return NextResponse.redirect(target, 308);
      }
    } else {
      localeRewrite = stripped;
      locale = localeSeg;
    }
  }
  // i18n: detect by IP so the visitor does not have to pick a language
  // (Dev, 2026-12-27). Vercel sets x-vercel-ip-country from the
  // connecting IP on every request; Accept-Language is only the
  // fallback when that header is absent (local dev, non-Vercel).
  // 302, not 308: a guess is not a permanent canonical move.
  // Skipped for /dashboard (it has its own redirect to
  // app.spiralid.com) and for non-GET requests (forms must not be
  // redirected). On a single-page subdomain host the same rule
  // applies to its root only ("/" — the path that rewrites to the
  // host's page; on app that page IS /dashboard, so the www
  // exclusion above does not apply there and the redirect must
  // fire, or a pt-BR visitor would always land on the English
  // dashboard).
  // Files (robots.txt, sw.js, /.well-known/*, …) have no language and
  // are always served as requested.
  const isLocaleRedirectTarget =
    (isLocaleHost &&
      request.method === "GET" &&
      pathname !== "/dashboard" &&
      !pathname.startsWith("/dashboard/")) ||
    (isSinglePageHost && request.method === "GET" && pathname === "/");
  if (!isLocalePrefix && isLocaleRedirectTarget && !isFilePath(pathname)) {
    const detected = detectLocale(request);
    if (detected) {
      const target = new URL(request.url);
      target.pathname = `/${detected}${pathname === "/" ? "" : pathname}`;
      return NextResponse.redirect(target, 302);
    }
  }
  // The dashboard lives on app.spiralid.com — www.spiralid.com/dashboard
  // is the old address and redirects there. Without this, a sign-in
  // that landed on www/dashboard showed the logged-out empty state
  // ("Prove you're human" + Get Verified) even though the signature
  // had verified and the session cookie existed. Localhost and
  // previews have no app subdomain, so they keep serving /dashboard
  // locally. (The /dashboard#section hash is not sent to the server,
  // so an anchored link lands on the app overview — acceptable.)
  // A locale-prefixed /dashboard on www goes to the same prefixed
  // root on app (the unprefixed case already redirects, and the
  // locale block above would otherwise serve the dashboard on www
  // in pt-BR/es instead of on its own host).
  if (
    (hostname === "www.spiralid.com" || hostname === "spiralid.com") &&
    (pathname === "/dashboard" ||
      pathname === "/pt-BR/dashboard" ||
      pathname === "/es/dashboard")
  ) {
    const prefix = pathname === "/dashboard" ? "" : `/${pathname.split("/")[1]}`;
    return NextResponse.redirect(new URL(`https://app.spiralid.com${prefix}/`), 308);
  }
  // F2 (2026-12-28): www /docs|/support|/status are duplicate hosts
  // for the subdomain surfaces — their canonical already points at
  // the subdomain — so they 308 to the subdomain root in the same
  // locale, leaving exactly one URL per surface. Localhost and
  // previews keep serving /docs locally (no subdomain there).
  // Only the exact root paths redirect; deeper paths fall through
  // to the normal handling (and 404 the same way they do today).
  const SUBDOMAIN_REDIRECTS: Record<string, string> = {
    docs: "https://docs.spiralid.com",
    support: "https://support.spiralid.com",
    status: "https://status.spiralid.com",
  };
  if (hostname === "www.spiralid.com" || hostname === "spiralid.com") {
    const segs = pathname.split("/").filter(Boolean);
    const maybeLocale = segs[0] === "pt-BR" || segs[0] === "es" ? segs[0] : null;
    const surface = maybeLocale ? segs[1] : segs[0];
    const extra = (maybeLocale ? segs.slice(2) : segs.slice(1)).length;
    const target = surface ? SUBDOMAIN_REDIRECTS[surface] : undefined;
    if (target && extra === 0) {
      const prefix = maybeLocale ? `/${maybeLocale}` : "";
      return NextResponse.redirect(new URL(`${target}${prefix}`), 308);
    }
  }
  // Same-origin plumbing every subdomain needs to keep working:
  // the PWA manifest and the service worker must be served from the
  // host that installed them. robots.txt and sitemap.xml also stay
  // same-origin (F6, 2026-12-28): they used to 308 to www, which
  // works but silently inherits www rules — serving them on the
  // subdomain host itself is the same content with no redirect.
  // The two ZK proving files are fetched by the dashboard on app.*:
  // a redirect to www makes that fetch cross-origin, and it fails.
  // Everything else that is not the subdomain's root is out of scope.
  const SAME_ORIGIN_ONLY = [
    "/manifest.webmanifest",
    "/sw.js",
    "/robots.txt",
    "/sitemap.xml",
    "/zk/spiral-human.wasm",
    "/zk/spiral-human.zkey",
  ];
  if (subdomain === "api") {
    const target = new URL(request.url);
    target.protocol = "https:";
    target.host = "www.spiralid.com";
    target.port = "";
    if (pathname === "/") {
      target.pathname = "/docs";
      target.hash = "#api-reference";
    }
    return NextResponse.redirect(target, 308);
  }
  if (rootPath && pathname === rootPath) {
    return NextResponse.redirect(new URL("/", request.url), 308);
  }
  if (rootPath && pathname !== "/" && !localeRewrite && !SAME_ORIGIN_ONLY.includes(pathname)) {
    const target = new URL(request.url);
    target.protocol = "https:";
    target.host = "www.spiralid.com";
    target.port = "";
    return NextResponse.redirect(target, 308);
  }
  const isSubdomainRoot = Boolean(rootPath) && pathname === "/";
  // P2-7: connect-src/img-src restricted (was `https:` / `https:`
  // anywhere). The browser only ever talks to same-origin APIs and
  // *.spiralid.com (app/api subdomains); RPCs, Discord and Stripe
  // are called server-side, never from the page, so they need no
  // connect-src entry. Images are local assets, data: QR codes and
  // blob: object URLs only — no arbitrary remote images.
  // Cloudflare Turnstile (the human check) runs inside an iframe of
  // its own origin; without this entry default-src blocks it.
  // Zero-knowledge proofs are computed in the browser with WebAssembly,
  // so the dashboard may compile it. No other page may, and JavaScript
  // eval stays blocked everywhere in production.
  const page = localeRewrite ?? (isSubdomainRoot ? rootPath : pathname);
  const wasm = page === "/dashboard" ? " 'wasm-unsafe-eval'" : "";
  const csp = [
    "default-src 'self'",
    "frame-src 'self' https://challenges.cloudflare.com",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${wasm}${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https://*.spiralid.com wss://*.spiralid.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  if (locale) requestHeaders.set("x-spiral-locale", locale);

  // A subdomain root rewrites to its page internally (URL stays "/"),
  // but still goes through the same CSP/nonce path as every page.
  // A locale prefix rewrites to the unprefixed page the same way.
  if (localeRewrite) {
    const response = NextResponse.rewrite(new URL(localeRewrite, request.url), {
      request: { headers: requestHeaders },
    });
    response.headers.set("Content-Security-Policy", csp);
    return response;
  }
  const response = isSubdomainRoot
    ? NextResponse.rewrite(new URL(rootPath as string, request.url), {
        request: { headers: requestHeaders },
      })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    /*
     * Locale-prefixed paths run the proxy even for prefetch
     * requests: the main matcher below skips prefetch, so a
     * prefetch of /pt-BR/* used to hit the App Router directly
     * and 404 (no [locale] segment exists) — every language
     * switch was a cold server render (~0.9s). With this entry
     * the prefetch gets the rewrite and returns the real RSC
     * payload, so the switch is instant when the menu prefetches it.
     */
    { source: "/pt-BR/:path*" },
    { source: "/es/:path*" },
    /*
     * All routes except static assets and image optimization, which do
     * not execute script and keep the headers from next.config.ts.
     */
    {
      source: "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
