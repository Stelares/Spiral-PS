# Spiral ID — Developer API & Explorer

Status: **local draft for review. The verify API below is live; the
SDK is a local skeleton (not published); signed webhooks are a DESIGN
only — no webhook endpoint exists yet.**

Public docs: https://docs.spiralid.com/ — this file is the
implementation-side companion (error codes, SDK, webhooks design).

## 1. Public verify API (live)

Base URL: `https://api.spiralid.com`

### GET /api/verify/:id

| Input | Returns |
| --- | --- |
| Pass id (`spiral_…`), `@handle`, or short code | Public pass verification state |
| EVM wallet (`0x` + 40 hex) | Live humanity score, no pass needed |

Response envelope: `{ "success": true, "data": { … } }`.
Errors: `{ "success": false, "error": { "message", "code" } }`.

Pass response fields (score is 0–1, three decimals; the wallet is
masked — the API never returns a full wallet address for a pass;
the wallet branch echoes the address you queried, which you
already know). What never reveals an exact score or a wallet is
the signed credential and the ZK proof (§3, `ZK-DESIGN.md`) — the
API itself returns the score, so integrators must check
`verifiedHuman`, not the score, for the strong proof.

```json
{
  "id": "spiral_…",
  "handle": "yourhandle",
  "shortCode": "a1B2c3D4",
  "score": 0.92,
  "isVerified": true,
  "verifiedHuman": true,
  "verification": {
    "accountVerified": true,
    "walletLinked": true,
    "humanCheckPassed": true,
    "humanCheckExpiresAt": "2026-12-31T00:00:00.000Z",
    "basicVerified": true,
    "communityVerified": false
  },
  "method": "wallet",
  "wallet": "0x742d…f44e",
  "memberSince": "2026-01-15T12:00:00.000Z",
  "passUrl": "https://www.spiralid.com/@yourhandle"
}
```

Social passes add `"method": "social"` and
`"communityVerified": true/false`, and are **never**
`"verifiedHuman": true` — and never `"verification.basicVerified":
true` either (Community Verified is its own, weaker seal).

Wallet and pass responses carry
`"verification": { "accountVerified", "walletLinked",
"humanCheckPassed", "humanCheckExpiresAt", "basicVerified",
"communityVerified" }` — except when no verification state exists
(the `demo` pass has no owner wallet; in degraded mode without a
database the wallet branch omits `verification` and
`verifiedHuman` falls back to the legacy score seal — see the route
header in `app/api/verify/[id]/route.ts`). `"basicVerified"` is the wallet-free level:
true when the identity holds an authenticated account (Google or
passkey sign-in) plus a fresh human check (valid 30 days). It means
exactly that — never the Verified Human seal, never a unique
identity. Use it for low-friction gating; gate anything with real
value on `"verifiedHuman": true`.

### The one rule integrators must follow

Check **`verifiedHuman`**, not the raw score, for the strong proof.
A social pass scores at most 0.40 and only fits low-value use
(channel access, small giveaways under ~US$ 10/account). Never use
it for airdrops, votes with value, paid campaigns, or token
whitelists — those need `verifiedHuman: true`.

### Auth & rate limits

| Caller | Limit |
| --- | --- |
| No key | 60 req/min per IP |
| API key (`spiral_live_…`) | 600 req/min per key and per IP |

Send the key as `Authorization: Bearer spiral_live_…` or the
`x-api-key` header. A presented but invalid or revoked key returns
401 — it does not fall back to the public limit. (Repeated bad keys
from one IP escalate 401 → 429 via abuse strikes.) Keys are issued by
hand (dashboard → API keys, max 10 active); only an HMAC hash is
stored server-side, so a database leak does not leak usable keys.

### Error codes

| HTTP | Code | Meaning |
| --- | --- | --- |
| 404 | `NOT_FOUND` | Pass not found — **or private**. Private passes 404 by design, exactly like a missing pass; do not treat 404 as "unverified". |
| 401 | `INVALID_API_KEY` | Presented key is invalid or revoked |
| 429 | `RATE_LIMITED` | Over the limit — back off; `Retry-After` (seconds) is sent on 429, together with `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` |
| 400 | `VALIDATION_ERROR` | Bad input — raised client-side by the SDK for a malformed wallet address, and returned by the ZK POST endpoints for malformed bodies. `GET /api/verify` itself never returns 400: an unknown id (including a malformed wallet-looking string) answers 404 |
| 500 | `INTERNAL_ERROR` | Server-side failure — retry later |

### Example

```bash
curl https://api.spiralid.com/api/verify/demo
```

## 2. TypeScript SDK (local skeleton, not published)

Source: `sdk/` — `SpiralClient` (`verifyPass`, `verifyWallet`),
offline credential verification (`verifyCredentialOffline`, Ed25519
via the public JWKS), typed `SpiralApiError` with the codes above.
See `sdk/README.md` and `sdk/examples/`. Tests:
`bun scripts/test-sdk.ts` (stubbed fetch, no network).

Rules: keys come from the environment, are sent only as a Bearer
header, and are never logged or hard-coded in examples.

## 3. Verifying a credential offline (no API call)

A Spiral ID credential is an Ed25519-signed JWT stating only
`verifiedHuman`, a coarse `scoreBand` (`below-50` / `50-74` /
`75-100`), expiry (30 days), and a pairwise pseudonym (`sub`) for
one audience. It reveals no wallet, no handle, no pass id, and no
exact score, and the pseudonym differs per audience.

Verify against the public JWKS — no API call, no tracking:

```
GET https://www.spiralid.com/.well-known/jwks.json
```

Check `iss` (`https://www.spiralid.com`), `aud` (your audience),
`exp`, signature (`EdDSA`), and that `verifiedHuman` is present and
a boolean. See `sdk/credentials.ts`.

### Basic Verified credential (wallet-free)

A person without a wallet can hand your community a **Basic
Verified credential** instead: an Ed25519-signed JWT stating only
`level: "basic"`, `basicVerified: true`, `verifiedHuman: false`,
the human-check expiry (`humanCheckExpiresAt`), and a pairwise
pseudonym (`sub`) for one audience. It reveals no wallet, no handle,
no pass id, and no score. It expires with the human check (at most
30 days from minting) and is revocable by `jti` the same way as the
credential above.

Verify it the same way (JWKS, `iss`, `aud`, `exp`, `EdDSA`), and
additionally check `level === "basic"` and `basicVerified === true`
— and that `humanCheckExpiresAt` is still in the future. A Basic
Verified credential is never the Verified Human seal: never accept
it where the seal is required, and never treat it as proof of a
unique identity. Owners issue one in the dashboard (no pass needed),
naming your community as the audience.

## 4. Signed webhooks — DESIGN (not implemented)

No webhook endpoint, event, or secret exists yet. This section is
the design to implement against when webhooks ship, so integrators
can plan — do not build a receiver that assumes delivery today.

### Events (planned)

| Event | When |
| --- | --- |
| `pass.verified` | A pass earns the Verified Human seal (score 50+, fresh human check, wallet active 90+ days — or the grandfathered legacy seal) |
| `pass.revoked` | A seal is lost (score fell below 50, human check expired, or verification revoked; pass made private) |
| `pass.score_changed` | Score band changed (band only, never the exact score) |

Payloads carry the pass id or handle, the seal state, the score
band, and the event timestamp — never a wallet address, exact
score, or private field.

### Signing

- Algorithm: **HMAC-SHA256** over `timestamp + "." + rawBody`,
  hex-encoded, with a per-endpoint secret (`whsec_…`, shown once
  at registration, stored hashed server-side like API keys).
- Headers on every delivery:
  - `Spiral-Signature`: `v1=<hex hmac>`
  - `Spiral-Timestamp`: Unix seconds when the event was signed
  - `Spiral-Idempotency-Key`: stable per event (`evt_…`, unique
    across retries of the same delivery)
  - `Spiral-Event`: event type, e.g. `pass.verified`
- Verification (receiver side):
  1. Reject when `|now - Spiral-Timestamp| > 300s` (**5-minute
     replay window**).
  2. Recompute the HMAC with the stored secret and compare in
     constant time; reject on mismatch.
  3. Deduplicate by `Spiral-Idempotency-Key` (keep keys ≥ 24h);
     a redelivery with the same key is a no-op, never a second
     grant.
  4. Only then process the event.

### Retries

Delivery retries with exponential backoff and jitter, up to 5
attempts over ~24h (e.g. 1m, 5m, 30m, 2h, 8h). A delivery is
successful only on HTTP 2xx; any other status, timeout (10s), or
TLS failure retries. After the 5th failure the event is dead-lettered
for manual inspection — never silently dropped, never retried
forever. The idempotency key is identical across all attempts of
one delivery.

### Secret rotation

Two secrets may be active during rotation (current + previous);
both signatures are accepted until the previous secret expires
(7 days). Rotation never requires downtime and never invalidates
in-flight deliveries.

### What webhooks will NOT do

- No delivery without an HTTPS endpoint with a valid certificate.
- No payload with private pass data: a private pass produces no
  webhook, and a pass made private stops future deliveries.
- No guarantee of ordering across event types; receivers must be
  idempotent and tolerate out-of-order `pass.score_changed`
  events (compare timestamps, keep the newest).

## 5. Explorer (local demo page)

`/explorer` (live in production since 2026-12-18 ~06:44 -03,
`dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`; still not in the sitemap — add only
with Dev's approval): look up a public pass
by id, handle, or short code through the live public API above —
private passes answer 404, exactly as the API does — and view
aggregate counts only (public passes, Verified Human public
passes, Community Verified public passes). No private profiles,
no per-user listing, no wallet addresses beyond the masked value
the public API already returns. Stats source: `lib/explorer.ts`
(aggregate `COUNT(*)` only; unavailable without a database).
