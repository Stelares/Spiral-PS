/**
 * Country redirects apply to pages only, and an explicit language
 * choice beats the country and is remembered. Runs the real proxy
 * function on in-memory requests: no server, no network.
 *
 * Run: bun scripts/test-locale-routing.ts
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { LOCALE_COOKIE } from "../lib/locale-preference";
import { proxy } from "../proxy";

let failed = 0;
function check(name: string, condition: boolean, extra = "") {
  console.log(`${condition ? "ok" : "FAIL"} - ${name}${condition ? "" : ` ${extra}`}`);
  if (!condition) failed++;
}

function visit(
  path: string,
  { country = "BR", cookie, host = "www.spiralid.com", method = "GET" }: { country?: string; cookie?: string; host?: string; method?: string } = {},
) {
  const headers = new Headers({ host, "x-vercel-ip-country": country });
  if (cookie) headers.set("cookie", `${LOCALE_COOKIE}=${cookie}`);
  const response = proxy(new NextRequest(`https://${host}${path}`, { headers, method }));
  const location = response.headers.get("location");
  const target = location ? new URL(location, `https://${host}`) : null;
  return {
    status: response.status,
    to: target ? (target.host === host ? "" : target.host) + target.pathname + target.search : null,
    rewrite: response.headers.get("x-middleware-rewrite"),
    setCookie: response.headers.get("set-cookie") ?? "",
    cache: response.headers.get("cache-control") ?? "",
  };
}

// --- Files are served as requested, whatever the country -------------------
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = [
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  ...readdirSync(join(root, "app/.well-known")).map((name) => `/.well-known/${name}`),
  "/.well-known/anything",
  ...readdirSync(join(root, "public"), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => `/${e.name}`),
  ...readdirSync(join(root, "public/zk"), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => `/zk/${e.name}`),
];
for (const path of files) {
  for (const country of ["BR", "MX"]) {
    const result = visit(path, { country });
    check(`${path} is not redirected in ${country}`, result.to === null, `-> ${result.to}`);
  }
}
check("a saved language does not redirect files", visit("/robots.txt", { cookie: "es" }).to === null);
check("a file with ?lang= is not a choice", visit("/robots.txt?lang=es").to === null);
for (const path of ["/zk/spiral-human.wasm", "/zk/spiral-human.zkey"]) {
  check(`${path} stays on the app host`, visit(path, { host: "app.spiralid.com" }).to === null);
}

// --- Pages keep following the country --------------------------------------
check("/ in BR", visit("/").to === "/pt-BR");
check("/pricing in BR", visit("/pricing?x=1").to === "/pt-BR/pricing?x=1");
check("/pricing in MX", visit("/pricing", { country: "MX" }).to === "/es/pricing");
check("/pricing in US", visit("/pricing", { country: "US" }).to === null);
check("a pass URL in BR", visit("/@some_handle").to === "/pt-BR/@some_handle");
check("app host root in BR", visit("/", { host: "app.spiralid.com" }).to === "/pt-BR");
check("a POST is never redirected by country", visit("/pricing", { method: "POST" }).to === null);
check("a country redirect saves nothing", visit("/pricing").setCookie === "");
check("opening /pt-BR/* saves nothing", visit("/pt-BR/pricing", { country: "US" }).setCookie === "");

// --- An explicit choice wins and is remembered -----------------------------
for (const [path, locale, to] of [
  ["/pt-BR/privacy?lang=en", "en", "/privacy"],
  ["/en/privacy", "en", "/privacy"],
  ["/en", "en", "/"],
  ["/pt-BR?lang=en", "en", "/"],
  ["/privacy?lang=es", "es", "/es/privacy"],
  ["/?lang=pt-BR", "pt-BR", "/pt-BR"],
  ["/pt-BR/discord/link?code=a%20b&lang=en", "en", "/discord/link?code=a+b"],
] as const) {
  const result = visit(path);
  check(`${path} -> ${to}`, result.to === to, `-> ${result.to}`);
  check(`${path} is a temporary, uncached redirect`, result.status === 307 && result.cache === "no-store");
  check(`${path} saves ${locale}`, result.setCookie.startsWith(`${LOCALE_COOKIE}=${locale};`), result.setCookie);
}
check("saved English beats BR", visit("/privacy", { cookie: "en" }).to === null);
check("saved English beats MX on the app host", visit("/", { cookie: "en", country: "MX", host: "app.spiralid.com" }).to === null);
check("saved Spanish beats BR", visit("/privacy", { cookie: "es" }).to === "/es/privacy");
check("saved Portuguese works in US", visit("/privacy", { cookie: "pt-BR", country: "US" }).to === "/pt-BR/privacy");
check("an unknown saved value falls back to the country", visit("/privacy", { cookie: "xx" }).to === "/pt-BR/privacy");
check("an unknown ?lang= is ignored", visit("/pt-BR/privacy?lang=xx").setCookie === "");

const saved = visit("/privacy?lang=en").setCookie;
check("the choice is shared across the site's hosts", /domain=\.spiralid\.com/i.test(saved), saved);
check("the choice lasts a year", /max-age=31536000/i.test(saved), saved);
check("the cookie is HttpOnly and Lax", /httponly/i.test(saved) && /samesite=lax/i.test(saved), saved);
check("other hosts get a host-only cookie", !/domain=/i.test(visit("/privacy?lang=en", { host: "preview.example" }).setCookie));

// --- A choice never leaves the site ----------------------------------------
for (const path of ["/en//evil.example", "/en///evil.example?lang=en", "//evil.example?lang=en", "/en/%2F%2Fevil.example"]) {
  const result = visit(path);
  check(`${path} stays on the same host`, !result.to || (result.to.startsWith("/") && !result.to.startsWith("//")), `-> ${result.to}`);
}

if (failed > 0) {
  console.error(`${failed} failed`);
  process.exit(1);
}
