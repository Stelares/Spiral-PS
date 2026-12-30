/**
 * The status page tells "degraded" from "unreachable", and the error
 * screens show nothing about the error. No server, no network.
 *
 * Run: bun scripts/test-status-and-error-screens.ts
 */
import { mock } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readHealthReport } from "../lib/health-response";
import { LOCALES } from "../lib/i18n";
import { ERROR_PAGE } from "../lib/i18n/error-page";

let failed = 0;
function check(name: string, condition: boolean, extra = "") {
  console.log(`${condition ? "ok" : "FAIL"} - ${name}${condition ? "" : ` ${extra}`}`);
  if (!condition) failed++;
}

// --- Status page -----------------------------------------------------------
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
globalThis.fetch = (async () => new Response(null, { status: 503 })) as unknown as typeof fetch;
const { GET } = await import("../app/api/health/route");
const response = await GET(new Request("http://localhost/api/health"));
const body: unknown = await response.json();
check("the health route answers 503 when a dependency is down", response.status === 503, String(response.status));
check("that 503 body reads as degraded, not unreachable", readHealthReport(body)?.status === "degraded", JSON.stringify(body));
for (const [name, value] of [
  ["no body", null],
  ["a gateway error page", "<html>502</html>"],
  ["a rate-limit answer", { error: "Too many requests" }],
  ["an unknown status", { status: "ok", checks: {}, timestamp: "2026-01-01" }],
  ["a status without checks", { status: "healthy", timestamp: "2026-01-01" }],
] as const) {
  check(`${name} means unreachable`, readHealthReport(value) === null);
}

// --- Error screens ---------------------------------------------------------
let pathname = "/";
mock.module("next/navigation", () => ({ usePathname: () => pathname }));
const { default: ErrorPage } = await import("../app/error");
const secret = Object.assign(new Error("connect ECONNREFUSED db.internal:5432"), { digest: "DIGEST-1234" });
for (const locale of LOCALES) {
  pathname = locale === "en" ? "/pricing" : `/${locale}/pricing`;
  const html = renderToStaticMarkup(createElement(ErrorPage, { error: secret, retry: () => {} }));
  const copy = ERROR_PAGE[locale];
  check(`${locale}: screen is in the page's language`, html.includes(copy.lead) && html.includes(copy.retry), html);
  check(`${locale}: home link keeps the language`, html.includes(`href="${locale === "en" ? "/" : `/${locale}`}"`), html);
  check(`${locale}: no error detail on screen`, !/ECONNREFUSED|db\.internal|DIGEST-1234/.test(html));
}

if (failed > 0) {
  console.error(`${failed} failed`);
  process.exit(1);
}
