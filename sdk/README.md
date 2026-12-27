# Spiral ID SDK (skeleton, v0.2.0 — local, not published)

TypeScript client for the public Spiral ID verify API, plus offline
verification of Ed25519-signed credentials via the public JWKS.

## Breaking change in v0.2.0 (2026-12-27)

`score` is now **0–100 (whole points)** on every `GET /api/verify`
response — wallet, pass, social (0–40) and demo (92). Before v0.2.0
real wallets and passes answered 0–1 while the demo answered 92.
If you scaled the score yourself (`Math.round(score * 100)`), drop
that: the value is already points. The seal rule is unchanged —
gate on `verifiedHuman`, not the raw score.

## Install

Not published on npm yet — this folder is the local skeleton.
Copy it into your project or point your package manager at the
folder; `npm install @spiral-id/sdk` will work only once it is
published.

## Verify a pass

```ts
import { SpiralClient, SpiralApiError } from "@spiral-id/sdk";

const spiral = new SpiralClient(); // no key: 60 req/min per IP
// With a key (600 req/min): new SpiralClient({ apiKey: process.env.SPIRAL_API_KEY })

try {
  const pass = await spiral.verifyPass("demo");
  if (pass.verifiedHuman) {
    console.log(`${pass.handle} is Verified Human (score ${pass.score})`);
  }
} catch (error) {
  if (error instanceof SpiralApiError) {
    // error.code: NOT_FOUND | INVALID_API_KEY | RATE_LIMITED | ...
    console.error(error.code, error.message);
  }
}
```

Check `verifiedHuman`, not the raw score: a social pass scores at
most 40, is never `verifiedHuman`, and only fits low-value use
(`communityVerified`).

## Verify a wallet (live score, no pass)

```ts
const wallet = await spiral.verifyWallet("0x742d35Cc6634C0532925a3b844Bc454e4438f44e");
console.log(wallet.verifiedHuman, wallet.score);
```

## Verify a signed webhook delivery

```ts
import { verifyWebhookSignature } from "@spiral-id/sdk/webhooks";

const result = await verifyWebhookSignature({
  secret: process.env.SPIRAL_WEBHOOK_SECRET, // from env, never logged
  rawBody: await request.text(), // raw bytes, exactly as received
  timestamp: request.headers.get("Spiral-Timestamp") ?? "",
  signature: request.headers.get("Spiral-Signature") ?? "",
});
if (!result.valid) return new Response("bad signature", { status: 401 });
// Then deduplicate by the Spiral-Idempotency-Key header (keep keys
// ≥ 24h) before processing the event.
```

Verification rejects timestamps more than 5 minutes old (replay
window) and compares the HMAC in constant time. During secret
rotation pass both secrets (`secret: [current, previous]`). Event
payloads carry the pass id/handle, the seal state and the score
band only — never a wallet address or an exact score. See
`sdk/webhooks.ts` and `../DEVELOPER-API.md` §4. No endpoint is
registered yet, so no delivery arrives today.

## Secrets

Never hard-code an API key or webhook secret. Read them from the
environment (`SPIRAL_API_KEY`, `SPIRAL_WEBHOOK_SECRET`). Keys are
sent only as an `Authorization: Bearer` header to the configured
base URL and are never logged.

Full contract, rate limits and the signed-webhooks design:
`../DEVELOPER-API.md`.

## Verify a credential offline (no API call)

```ts
import { verifyCredentialOffline } from "@spiral-id/sdk/credentials";

const cred = await verifyCredentialOffline(jwt, "my-community");
if (cred.verifiedHuman) {
  // cred.scoreBand: "below-50" | "50-74" | "75-100"
  // cred.subject: pairwise pseudonym, unlinkable across audiences
}
```

The signature is checked against
`https://www.spiralid.com/.well-known/jwks.json`. The issuer never
learns where a credential is presented.

## Error codes

| Code | Meaning |
| --- | --- |
| `NOT_FOUND` | Pass not found — or private (private passes 404 by design) |
| `INVALID_API_KEY` | Presented key is invalid or revoked |
| `RATE_LIMITED` | 60/min without a key, 600/min with one — back off |
| `VALIDATION_ERROR` | Bad input (e.g. malformed wallet address) |
| `NETWORK_ERROR` | Could not reach Spiral ID |
| `INVALID_RESPONSE` | Non-JSON response from the server |
| `INTERNAL_ERROR` / `ERROR` | Server-side failure — retry later |
