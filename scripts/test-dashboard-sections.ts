/**
 * Dashboard menu switching tests (no-pass identity).
 *
 * Bug (2026-12-18): with no Spiral Pass — e.g. a Google/passkey
 * identity that has not linked a wallet — the dashboard rendered
 * ONLY the #overview section. The sidebar / bottom tab bar still
 * offered all five sections, so tapping Pass / Score / Devs /
 * Security changed the nav highlight and nothing else: the menus
 * looked dead. The other four sections lived only inside the
 * `pass ? ...` branch.
 *
 * Run against a local server started with the SAME session secret:
 *   SESSION_SECRET=<redacted>
 *   SESSION_SECRET=<redacted>
 *
 * (P2-11, 2026-12-28: the dev server no longer falls back to a dev
 * literal — SESSION_SECRET is required on both sides now, so plain
 * `bun run dev` without it refuses session work.)
 *
 * Checks, over real HTTP against the running app + the component
 * source:
 *  1. A Google-only identity session has no pass (/api/auth/session
 *     returns pass: null) — Dev's state when the bug was reported.
 *  2. /dashboard with that session -> 200 (guard passes).
 *  3. The no-pass branch of DashboardClient renders all five
 *     sections (overview, spiral-pass, score, developers, security).
 *  4. Every <section> in DashboardClient carries
 *     hidden={activeSection !== ...} — a panel without it can never
 *     be switched away from / to.
 *
 * Clicking the menus in a real browser is a device test (Dev on
 * iPhone); this proves the panels exist and are wired to the same
 * activeSection state the nav writes.
 */
import { readFileSync } from "node:fs";
import { signSessionToken } from "../lib/session";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const SECRET = process.env.SESSION_SECRET;
if (!SECRET) {
  console.error("Set SESSION_SECRET (same value as the dev server) before running this script.");
  process.exit(1);
}
const secretKey = new TextEncoder().encode(SECRET);

const GOOGLE_IDENTITY = "test-identity-dashboard-nopass";

const SECTION_IDS = ["overview", "spiral-pass", "score", "developers", "security"] as const;

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function assert(cond: unknown, label: string): asserts cond {
  if (!cond) throw new Error(label);
}

async function mintGoogleOnlyToken(): Promise<string> {
  return signSessionToken(
    { address: "", createdAt: Date.now(), identityId: GOOGLE_IDENTITY, methods: ["google"] },
    secretKey,
  );
}

async function get(path: string, cookie?: string) {
  const res = await fetch(BASE + path, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  return { status: res.status, text: await res.text() };
}

const googleCookie = `spiral-session=${await mintGoogleOnlyToken()}`;

await check("google-only identity session has no pass", async () => {
  const res = await fetch(BASE + "/api/auth/session", {
    headers: { Cookie: googleCookie },
  });
  const json = await res.json().catch(() => null);
  assert(res.status === 200, `session status=${res.status}`);
  assert(json?.data?.pass === null, `expected pass null, got ${JSON.stringify(json?.data?.pass)}`);
});

await check("dashboard renders (200) for a google-only identity", async () => {
  const { status } = await get("/dashboard", googleCookie);
  assert(status === 200, `dashboard status=${status}`);
});

const source = readFileSync(new URL("../components/DashboardClient.tsx", import.meta.url), "utf8");

await check("no-pass branch renders all five sections", () => {
  const start = source.indexOf("{!pass ? (");
  assert(start !== -1, "no-pass branch not found");
  const passBranch = source.indexOf("{/* 1 · Overview */}", start);
  assert(passBranch !== -1, "pass branch marker not found");
  const noPass = source.slice(start, passBranch);
  for (const id of SECTION_IDS) {
    assert(noPass.includes(`<section id="${id}"`), `no-pass branch is missing <section id="${id}">`);
  }
});

await check("every dashboard section is switchable (hidden by activeSection)", () => {
  const tags = [...source.matchAll(/<section id="([^"]+)"([^>]*)>/g)];
  assert(tags.length >= 5, `expected >= 5 sections, found ${tags.length}`);
  for (const [, id, attrs] of tags) {
    assert(
      attrs.includes("hidden={activeSection"),
      `<section id="${id}"> has no hidden={activeSection ...} prop — it can never be switched`,
    );
  }
});

console.log(`\ntest-dashboard-sections: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
