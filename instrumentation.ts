/**
 * Stage 3 — Node.js stability: process-level error visibility.
 *
 * Serverless instances had no handler for unhandled rejections or
 * uncaught exceptions, so a stray rejected promise (a background
 * `after()` task, a fire-and-forget cleanup, a socket error) died
 * silently — or crashed the instance with no trace of which promise
 * it was. These handlers LOG ONLY: they never call process.exit
 * (the platform owns instance lifecycle) and never swallow the
 * error — Node still applies its default behavior after logging,
 * but now the cause is in the logs instead of invisible.
 *
 * `onRequestError` gives the same visibility for errors Next.js
 * catches during a request (route handler throws, render fails):
 * the request id/digest is logged so a 500 in the dashboard can be
 * traced to the failing route instead of guessed at.
 *
 * Runtime split (why the handlers live in instrumentation.node.ts):
 * Next compiles this file for BOTH the Node.js and the Edge
 * runtime (the proxy in proxy.ts runs on Edge), and Turbopack
 * warns on any statically reachable process.on /
 * process.listenerCount in the Edge bundle — a NEXT_RUNTIME guard
 * alone does NOT silence it (verified: 4 warnings remain), and
 * neither does `export const runtime = "nodejs"` (Next ignores it
 * here). So the Node-only code is a separate module loaded with a
 * dynamic import only when the runtime is not Edge; the Edge
 * bundle never references it and the build emits 0 Edge Runtime
 * warnings. Behavior is unchanged on Node.js (verified by
 * scripts/test-stage34.ts). onRequestError is runtime-agnostic
 * (console.error only) and stays in this file, active in both
 * runtimes.
 */

import { maskSensitiveInText, maskSensitiveInUrl } from "./lib/mask";

export async function register(): Promise<void> {
  // Skip only in the Edge runtime: Next sets NEXT_RUNTIME to
  // "nodejs" on the Node.js server and "edge" on Edge. Anything
  // else (bun test runner, plain node) is a Node-like runtime and
  // must still get the handlers — guarding on === "nodejs" would
  // silently disable them outside Next (scripts/test-stage34.ts
  // caught exactly that).
  if (process.env.NEXT_RUNTIME === "edge") return;
  const { registerNodeHandlers } = await import("./instrumentation.node");
  registerNodeHandlers();
}

/** P2-8 / P2-11 extension — a request URL can carry a wallet
 *  address or a long Pass id in the path (/api/verify/0x…,
 *  /api/verify/spiral_…), and a query string can carry an
 *  identifier too: mask them before logging. P2-4 — the same
 *  mask runs over error.message: a DB/driver error can echo a
 *  64-hex commitment/nullifier hash or a path param in its
 *  message. Shared helpers live in lib/mask.ts (also used by
 *  logAbuse in lib/abuse.ts and handleError in lib/http.ts). */
export function onRequestError(
  error: { digest?: string } & Error,
  request: { method: string; url: string },
): void {
  // P2-8 — log only digest + error.message, never the stack (it can
  // carry DB/driver error values) and never the raw URL.
  // P2-4 — the message itself is masked (see above).
  console.error(
    "[node] request error",
    request.method,
    maskSensitiveInUrl(request.url),
    "digest=",
    error?.digest ?? "none",
    maskSensitiveInText(error?.message ?? String(error)),
  );
}
