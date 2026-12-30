/**
 * Where a manual end-to-end script may send its requests. These
 * scripts sign in, write rows and change settings, so the default is
 * a local server, and any other host needs a deliberate opt-in:
 *
 *   TEST_BASE_URL=https://preview.example ALLOW_REMOTE_WRITES=preview.example bun scripts/<name>.ts
 *
 * The opt-in names the exact host. A blanket "yes" left in a shell
 * would silently carry over to the next target.
 */
const DEFAULT_TARGET = "http://localhost:3000";

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** The origin to use, or an Error explaining the refusal. */
export function resolveWriteTarget(env: Record<string, string | undefined>): string | Error {
  const raw = env.TEST_BASE_URL?.trim() || DEFAULT_TARGET;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return new Error("TEST_BASE_URL is not a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return new Error("TEST_BASE_URL must be an http or https URL.");
  }
  if (isLoopback(url.hostname) || env.ALLOW_REMOTE_WRITES?.trim() === url.host) return url.origin;
  return new Error(
    `This script writes data, and ${url.host} is not a local server. ` +
      `Nothing was sent. To write there on purpose, set ALLOW_REMOTE_WRITES=${url.host}.`,
  );
}

/** Call before the first request: prints the refusal and exits. */
export function requireWriteTarget(): string {
  const target = resolveWriteTarget(process.env);
  if (target instanceof Error) {
    console.error(target.message);
    process.exit(1);
  }
  return target;
}
