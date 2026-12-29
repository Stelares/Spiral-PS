/**
 * Log masking for identifiers that must never reach server logs in
 * the clear (P2-8, P2-11 + extension).
 *
 * Pure string functions, no imports — deliberately dependency-free so
 * they can be used from instrumentation.ts (compiled for both the
 * Node.js and the Edge runtime) as well as from lib/ modules.
 *
 * What it masks:
 *  - `0x` + 40 hex — a wallet address in a request path
 *    (e.g. /api/verify/0x…).
 *  - `spiral_` + 32 hex — the long Spiral Pass id (e.g.
 *    /api/verify/spiral_…). The id is public via the API itself,
 *    not PII — masking it here is hardening, not emergency.
 *  - Any standalone run of 64+ hex chars — a ZK commitment hash
 *    (/api/zk/commitment/<hash>), a nullifier hash
 *    (/api/zk/nullifiers/<hash>), a SHA-256 digest echoed by a
 *    DB-driver error (e.g. a unique-violation DETAIL), or a
 *    fingerprint/IP hash. Both are one-way public replay keys by
 *    design (low sensitivity), but they are correlatable
 *    identifiers and the intent is "no identifier in logs".
 *    The run-length form ({64,}) also covers longer hex runs
 *    (e.g. two concatenated hashes) instead of masking only the
 *    first 64 chars and leaking the tail. The intentional
 *    log-safe 16-hex truncated hashes (discordIdHash, abuse-log
 *    ipHash) are untouched — they are the approved log form.
 *  - The query string (and any fragment) of a URL: request.url
 *    includes `?…`, and a query can carry an identifier too, so
 *    the logged URL is path-only.
 *
 * Order matters: the 64+ hex mask runs FIRST, so a `0x`-prefixed
 * 64-hex hash (a tx-style hash) is masked as one run instead of
 * the 0x-address mask eating its first 40 chars and leaking the
 * remaining 24.
 */
export function maskSensitiveInText(text: string): string {
  return text
    .replace(/(?<![0-9a-fA-F])[0-9a-fA-F]{64,}(?![0-9a-fA-F])/g, "…masked-64-hex")
    .replace(/0x[a-fA-F0-9]{40}/g, "0x…masked")
    .replace(/spiral_[0-9a-f]{32}/gi, "spiral_…masked");
}

export function maskSensitiveInUrl(url: string): string {
  const withoutQuery = url.split(/[?#]/, 1)[0];
  return maskSensitiveInText(withoutQuery);
}
