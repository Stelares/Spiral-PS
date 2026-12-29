import type { NextConfig } from "next";

// Content-Security-Policy is set per request with a nonce in proxy.ts
// (no 'unsafe-inline' for scripts). The headers below apply to every
// route including static assets.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    // spiralid.com/@handle -> the public Spiral Pass. The "@" stays in
    // the destination: it tells getPass to look the value up as a name.
    return [{ source: "/@:handle", destination: "/pass/@:handle" }];
  },
  async redirects() {
    return [
      { source: "/favicon.ico", destination: "/favicon.png", permanent: false },
      // Canonical demo pass URL is /@demo.
      { source: "/pass/demo", destination: "/@demo", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // P2-6: /api/* never serves HTML, but it gets a restrictive
        // CSP anyway so a future HTML-serving route is not silently
        // unprotected (the proxy.ts matcher skips /api/, so this is
        // the only place API responses get a CSP). JSON is unaffected.
        source: "/api/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          },
        ],
      },
      {
        // ZK proving artifacts (wasm 1.7 MB + zkey 500 KB): served
        // immutable because the URLs are versioned
        // (?v=<ZK_ARTIFACT_VERSION> in lib/zk-prove.ts). A new
        // ceremony bumps the version and busts every cache; without
        // the query version these same URLs must never be immutable.
        // Chunks (public/zk/chunks/*) are build inputs only — they
        // ride along with the same rule and are never fetched by
        // browsers in normal use.
        source: "/zk/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // Versioned social images (?v=2 in lib/page-meta.ts): safe
        // to cache hard. All three locale variants carry the same
        // version query; bumping it busts every cache.
        source: "/:file(og.png|og-pt-BR.png|og-es.png)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // robots.txt / sitemap.xml / manifest: public, generated
        // from code, content changes only on a deploy or a content
        // pass. An hour of edge cache + background revalidation is
        // safe; a deploy is not held back by a stale copy for long.
        source: "/:file(robots.txt|sitemap.xml|manifest.webmanifest)",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600, stale-while-revalidate=86400" }],
      },
      {
        source: "/:file(logo.png|favicon.png|apple-touch-icon.png|icon-192.png|icon-512.png|icon-maskable-192.png|icon-maskable-512.png)",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
      {
        // Public verification keys. The ZK vkey changes only with a
        // new ceremony (ZK_ARTIFACT_VERSION); JWKS changes on key
        // rotation. Both are safe to cache at the edge.
        source: "/.well-known/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600, stale-while-revalidate=86400" }],
      },
      {
        // Service worker must never be served stale: browsers check it
        // for updates, and a cached copy would pin an old worker.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
