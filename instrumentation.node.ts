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

export function registerNodeHandlers(): void {
  try {
    if (!process.listenerCount("unhandledRejection")) {
      process.on("unhandledRejection", (reason: unknown) => {
        console.error(
          "[node] unhandledRejection",
          reason instanceof Error ? reason.stack ?? reason.message : reason,
        );
      });
    }
    if (!process.listenerCount("uncaughtException")) {
      process.on("uncaughtException", (error: Error) => {
        console.error("[node] uncaughtException", error?.stack ?? error?.message ?? error);
      });
    }
  } catch (error) {
    // Instrumentation must never break startup: log and continue.
    console.error("[node] instrumentation register failed", (error as Error)?.message ?? error);
  }
}
