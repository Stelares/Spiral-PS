export {}; // make this file a module so top-level await typechecks in `next build`

/**
 * /pricing guild-step modal tests (single shared dialog).
 *
 * Run against a local dev server:
 *   bun run dev
 *   bun scripts/test-pricing-modal.ts
 *
 * Background (2026-12-18): the guild step used to render inline once
 * per paid card, so opening Community + Campaign + Platform showed
 * the same step three times side by side, each clipped by its narrow
 * card column. It is now ONE shared dialog rendered as a centered
 * viewport overlay, opened from any paid-plan CTA.
 *
 * Checks, over real HTTP against the running app:
 *  1. /pricing returns 200.
 *  2. SSR HTML has zero copies of "Which server is this for?" — the
 *     dialog is closed by default and renders only when opened.
 *  3. Each paid-plan CTA label appears exactly once in SSR HTML
 *     (one trigger button per card).
 *  4. In the served JS, the dialog heading and the new short Skip
 *     label appear exactly once each (dictionary chunk), and one
 *     chunk holds the modal's backdrop and panel classes (component
 *     chunk) — i.e. one dialog, one Skip button.
 *  5. The old Skip label is gone from the served chunk (it was the
 *     label visible in Dev's screenshot from a stale pre-deploy
 *     page load).
 */

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const res = await fetch(`${BASE}/pricing`);
const html = await res.text();
// Rendered markup only: the inline RSC payload in <script> blocks
// repeats the page text and carries the whole dictionary.
const htmlNoScripts = html.replace(/<script[\s\S]*?<\/script>/g, "");

await check("/pricing returns 200", async () => {
  assert(res.status === 200, `status ${res.status}`);
});

await check("SSR HTML has zero guild-step headings (dialog closed by default)", async () => {
  assert(count(htmlNoScripts, "Which server is this for?") === 0, `found ${count(htmlNoScripts, "Which server is this for?")}`);
});

await check("each paid CTA appears exactly once in SSR HTML", async () => {
  for (const cta of ["Start Community", "Run a Campaign", "Start Platform"]) {
    assert(count(htmlNoScripts, cta) === 1, `${cta}: found ${count(htmlNoScripts, cta)}`);
  }
});

// Find the chunks with the dialog's text and its component: the text
// lives in the dictionary, which the bundler puts in its own chunk.
const chunkUrls = [...html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]);
assert(chunkUrls.length > 0, "no JS chunks found in /pricing HTML");
let dialogChunk = "";
let componentChunk = "";
for (const url of chunkUrls) {
  const chunk = await (await fetch(`${BASE}${url}`)).text();
  if (!dialogChunk && chunk.includes("Which server is this for?")) dialogChunk = chunk;
  if (!componentChunk && chunk.includes("pricing-modal-backdrop")) componentChunk = chunk;
}

await check("pricing chunk found and contains the dialog", async () => {
  assert(dialogChunk.length > 0, "no chunk contains the dialog heading");
});

await check("dialog heading appears exactly once in the served chunk (one dialog)", async () => {
  assert(count(dialogChunk, "Which server is this for?") === 1, `found ${count(dialogChunk, "Which server is this for?")}`);
});

await check("new short Skip label appears exactly once (one Skip button)", async () => {
  assert(count(dialogChunk, "Skip — pick the server later") === 1, `found ${count(dialogChunk, "Skip — pick the server later")}`);
});

await check("old Skip label is gone from the served chunk", async () => {
  assert(count(dialogChunk, "I'll pick the server after paying") === 0, `found ${count(dialogChunk, "I'll pick the server after paying")}`);
});

await check("modal backdrop class present in the served chunk", async () => {
  assert(componentChunk.includes("pricing-modal-backdrop"), "pricing-modal-backdrop missing");
  assert(componentChunk.includes("pricing-modal-panel"), "pricing-modal-panel missing");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
