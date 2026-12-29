/**
 * Node.js-only process handlers (Stage 3).
 *
 * Lives in its own module on purpose: instrumentation.ts is
 * compiled for BOTH the Node.js and the Edge runtime (the proxy
 * runs on Edge), and Turbopack flags any statically reachable
 * process.on / process.listenerCount in the Edge bundle. This
 * file is therefore never statically imported — instrumentation.ts
 * loads it with a dynamic import only when the runtime is not
 * Edge (NEXT_RUNTIME === "edge" skips it), so the Edge bundle
 * never contains a reference to it and the build emits 0 Edge
 * Runtime warnings.
 *
 * Handlers LOG ONLY: they never call process.exit (the platform
 * owns instance lifecycle) and never swallow the error — Node
 * still applies its default behavior after logging.
 */

import { maskSensitiveInText } from "./lib/mask";

export function registerNodeHandlers(): void {
  try {
    if (!process.listenerCount("unhandledRejection")) {
      process.on("unhandledRejection", (reason: unknown) => {
        // P2-8 — message only: a rejection reason's stack (or a raw
        // non-Error value) can carry DB/driver error values.
        // P2-4 — the message itself is masked: it can echo a
        // 64-hex commitment/nullifier hash or a path param.
        console.error(
          "[node] unhandledRejection",
          maskSensitiveInText(reason instanceof Error ? reason.message : String(reason)),
        );
      });
    }
    if (!process.listenerCount("uncaughtException")) {
      process.on("uncaughtException", (error: Error) => {
        // P2-8 — message only: the stack can carry DB/driver values.
        // P2-4 — masked, as above.
        console.error("[node] uncaughtException", maskSensitiveInText(error?.message ?? String(error)));
      });
    }
  } catch (error) {
    // Instrumentation must never break startup: log and continue.
    console.error("[node] instrumentation register failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
  }
}
