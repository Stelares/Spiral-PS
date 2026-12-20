/**
 * Log masking for identifiers that must never reach server logs in
 * the clear (P2-8, P2-11 + extension).
 *
 * Pure string function, no imports — deliberately dependency-free so
 * it can be used from instrumentation.ts (compiled for both the
 * Node.js and the Edge runtime) as well as from lib/ modules.
 *
 * What it masks:
 *  - `0x` + 40 hex — a wallet address in a request path
 *    (e.g. /api/verify/0x…).
 *  - `spiral_` + 32 hex — the long Spiral Pass id (e.g.
 *    /api/verify/spiral_…). The id is public via the API itself,
 *    not PII — masking it here is hardening, not emergency.
 *  - The query string (and any fragment): request.url includes
 *    `?…`, and a query can carry an identifier too, so the logged
 *    URL is path-only.
 */
export function maskSensitiveInUrl(url: string): string {
  const withoutQuery = url.split(/[?#]/, 1)[0];
  return withoutQuery
    .replace(/0x[a-fA-F0-9]{40}/g, "0x…masked")
    .replace(/spiral_[0-9a-f]{32}/gi, "spiral_…masked");
}
