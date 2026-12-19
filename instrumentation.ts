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
 */

export async function register(): Promise<void> {
  if (typeof process === "undefined") return;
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

export function onRequestError(
  error: { digest?: string } & Error,
  request: { method: string; url: string },
): void {
  console.error(
    "[node] request error",
    request.method,
    request.url,
    "digest=",
    error?.digest ?? "none",
    error?.stack ?? error?.message ?? error,
  );
}
