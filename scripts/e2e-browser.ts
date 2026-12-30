/**
 * Shared pieces of the real-browser checks (scripts/e2e-*-browser.ts):
 * Chrome with a virtual authenticator, against a local server and a
 * local database only.
 */
import { Pool } from "pg";
import { chromium, type Page } from "playwright-core";

export const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const DB_URL = process.env.DATABASE_URL ?? "";
for (const url of [BASE, DB_URL]) {
  if (!URL.canParse(url) || new URL(url).hostname !== "localhost") {
    console.error("BASE_URL and DATABASE_URL must both point to localhost");
    process.exit(1);
  }
}

export const db = new Pool({ connectionString: DB_URL });
await db.query("DELETE FROM v2_rate_limits").catch(() => null);
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
);

let failed = 0;
export function check(name: string, ok: boolean, detail: unknown = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok" : "FAIL"} - ${name}${ok ? "" : ` (${String(detail)})`}`);
}

/** Runs the checks, closes everything and sets the exit code. */
export async function runChecks(checks: () => Promise<void>) {
  try {
    await checks();
  } finally {
    await browser.close();
    await db.end();
  }
  if (failed > 0) {
    console.error(`\n${failed} failed`);
    process.exit(1);
  }
  console.log("\nall passed");
}

/** A device: its own cookies and its own authenticator. */
export async function device() {
  const context = await browser.newContext({ locale: "en-US" });
  await context.route((url) => url.hostname !== "localhost", (route) => route.abort());
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return page;
}

export async function press(page: Page, button: string, path: string) {
  const answered = page.waitForResponse((response) => response.url() === `${BASE}${path}`);
  await page.getByRole("button", { name: button }).click();
  const response = await answered;
  // A successful sign-in navigates away, and the body goes with it.
  return { status: response.status(), body: await response.json().catch(() => null) };
}

export function api(page: Page, path: string, method: string) {
  return page.evaluate(
    async ([url, verb]) => (await fetch(url, { method: verb })).status,
    [path, method] as const,
  );
}

export async function signIn(page: Page) {
  await page.goto(`${BASE}/auth/sign-in?return=/verify`, { waitUntil: "networkidle" });
  const result = await press(page, "Continue with Passkey", "/api/auth/passkey/login");
  if (result.status === 200) await page.waitForURL(`${BASE}/verify`);
  return result;
}

export const signedIn = async (page: Page) =>
  Boolean((await (await page.request.get(`${BASE}/api/auth/session`)).json())?.data?.session);

