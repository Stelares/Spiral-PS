# Spiral ID — Developer API & Explorer

Status: **local draft for review. The verify API below is live; the
SDK is a local skeleton (not published); signed webhooks are
implemented locally (signing, verification, delivery queue and
receiver docs in the repo) but no endpoint is registered and no
delivery leaves the machine — see §4.**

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

Pass response fields (score is 0–100, a whole number; the wallet is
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
  "score": 92,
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

Pass responses, and wallet responses for a wallet whose pass is
public, carry `"verification": { "accountVerified", "walletLinked",
"humanCheckPassed", "humanCheckExpiresAt", "basicVerified",
"communityVerified" }` — except when no verification state exists
(the `demo` pass has no owner wallet; in degraded mode without a
database `verification` is omitted and `verifiedHuman` is `false`,
never the legacy score seal — see the route header in
`app/api/verify/[id]/route.ts`). A wallet lookup for a private pass
answers exactly like one for a wallet without a pass: `address`,
`score`, `isVerified` and `verifiedHuman`, with no `verification`.
Treat the block as optional. `"basicVerified"` is the wallet-free level:
true when the identity holds an authenticated account (Google or
passkey sign-in) plus a fresh human check (valid 30 days). It means
exactly that — never the Verified Human seal, never a unique
identity. Use it for low-friction gating; gate anything with real
value on `"verifiedHuman": true`.

### Names and short codes

`@value` looks up a name first; a plain `value` looks up a pass id
or an exact short code first (short codes are case-sensitive, names
are not), then a name. Send the `@` when you mean a name. New names
and new short codes are never equal to each other.

### The long Pass id (`id`) is a stable public identifier

Every pass response carries `"id": "spiral_…"` — the pass's long
identifier (`spiral_` + 32 hex characters). It is a **stable public
contract**: the API always returns it for a public pass, and you can
look a pass up by it, by `@handle`, or by short code
(`GET /api/verify/:id` accepts all three). It is public by design,
not a secret — it is also the legacy pass URL (`/pass/spiral_…`,
which redirects to the canonical short link) — and it reveals
nothing beyond the public pass itself: no wallet, no private field.
For links and display, prefer the `@handle` or short code; store the
long id if you need a stable key for a pass. Deprecation or removal
remains possible in a future API version, with notice here; there is
no plan to remove it.

### The one rule integrators must follow

Check **`verifiedHuman`**, not the raw score, for the strong proof.
A social pass scores at most 40 and only fits low-value use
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

### Included calls & pay-as-you-go overage (roadmap, not live)

Monthly included-call quotas per plan and pay-as-you-go overage are a
planned model, not a live feature: nothing meters monthly calls,
nothing charges for overage, and nothing blocks a caller that passes
any quota. The per-minute rate limits above are the only enforcement
that exists today. Quotas and overage pricing will be announced here
when they are actually enforced — do not build a billing assumption
on any number in this section.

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

## 2b. ZK proof verify (per-app / per-action nullifier)

`POST /api/zk/verify` accepts either a legacy `audience` or
`appId` + `actionId`. The pair is composed into the audience
`<appId>.<actionId>` (`lib/zk-audience.ts`, `composeScopedAudience`)
that the existing Groth16 circuit already accepts — no circuit
recompile, no new trusted setup. The circuit nullifier is
`Poseidon(secret, audience)`, so the same identity yields a
different nullifier per app and per action. Replay of the same
proof for the same scope is rejected, and a proof recorded for one
app+action cannot be replayed for another. Sending both `audience`
and `appId` + `actionId` is allowed only when the audience equals
the composed scope. The response echoes `appId` / `actionId` when
the request was scoped. Provers derive the same audience offline
with `computeScopedNullifier` (`lib/zk.ts`).

What a success means: the proof is valid, its commitment was
registered for this audience, the owner still holds the Verified Human
seal, their current score band meets `thresholdBand`, and this person
had not been verified for this audience before. Each person gets one
verified proof per audience, permanently; for something recurring, use
a new `actionId` each time. Checking a proof offline confirms the math
only, none of the rest.

| Code (400) | Meaning |
|---|---|
| `COMMITMENT_NOT_REGISTERED` | Unknown, expired, or registered for another audience |
| `NOT_VERIFIED_HUMAN` | The owner no longer holds the seal |
| `THRESHOLD_NOT_MET` | The owner's current score is below `thresholdBand` |
| `NULLIFIER_REUSED` | This proof, or this person, was already verified for this audience |

`GET /api/zk/commitment/<commitment>` needs the same `audience` (or
`appId` + `actionId`) as query parameters. It confirms registration
only, so do not use it in place of the verify call.

```
POST /api/zk/verify
{ "proof": { … }, "publicSignals": [ … ], "appId": "my-app", "actionId": "claim-role" }
```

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
30 days from minting), rounded down to the start of that UTC day — or
of the hour or minute on the last day — so the exact moment cannot be
used to match one person across communities. It is revocable by `jti`
the same way as the credential above.

Verify it the same way (JWKS, `iss`, `aud`, `exp`, `EdDSA`), and
additionally check `level === "basic"` and `basicVerified === true`
— and that `humanCheckExpiresAt` is still in the future. A Basic
Verified credential is never the Verified Human seal: never accept
it where the seal is required, and never treat it as proof of a
unique identity. Owners issue one in the dashboard (no pass needed),
naming your community as the audience.

## 4. Signed webhooks — implemented locally, no endpoints yet

Signing, verification, the delivery queue and the receiver SDK
helper are implemented in the repo (`lib/webhooks.ts`,
`lib/webhooks-delivery.ts`, `lib/webhooks-queue-db.ts`,
`lib/webhooks-drain.ts`, `sdk/webhooks.ts`; tests
`bun scripts/test-webhooks.ts`,
`bun scripts/test-webhook-queue-db.ts`,
`bun scripts/test-webhook-drain.ts`). **No endpoint is registered and no
delivery leaves the machine**: delivery stays disabled until Dev
sets `SPIRALID_WEBHOOKS_ENABLED=1` and registers receiver URLs +
secrets via `SPIRALID_WEBHOOK_ENDPOINTS`. Emission points exist in
the verification/seal paths (`revokeVerification` in
`lib/verification.ts`, `recordGrant` / `removeGrant` in
`lib/discord.ts`) and are fail-open logging only — they never block
the live flow. Once endpoints are configured, deliveries leave
through the drain below — do not build a receiver that assumes
delivery before endpoints exist.

### Events

| Event | When |
| --- | --- |
| `verification.granted` | A pass earns the Verified Human seal (score 50+, fresh human check, wallet active 90+ days — or the grandfathered legacy seal) |
| `verification.revoked` | A seal is lost (score fell below 50, human check expired, or verification revoked; pass made private) |
| `verification.changed` | Score band changed (band only, never the exact score) |

(These are the implemented names for the design section's planned
events: `pass.verified` → `verification.granted`, `pass.revoked` →
`verification.revoked`, `pass.score_changed` →
`verification.changed`. The signing contract below is unchanged
from the design.)

Payloads carry the pass id or handle, the seal state, the score
band, and the event timestamp — never a wallet address, exact
score, or private field. Example:

```json
{
  "id": "evt_…",
  "type": "verification.granted",
  "createdAt": "2026-12-26T00:00:00.000Z",
  "pass": { "id": "spiral_…", "handle": "yourhandle" },
  "seal": "verified-human",
  "scoreBand": "75-100"
}
```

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

### Delivery drain

Enqueued events are delivered by a drain, not by the emission
path. Delivery records are persistent (`v2_webhook_deliveries`,
`lib/webhooks-queue-db.ts`), so a restart never loses a queued
event.

- **Inline (best-effort):** after enqueueing, the emitter
  triggers `processDueDeliveriesDb` fire-and-forget, so delivery
  is usually attempted within seconds of the event, without
  delaying the request that emitted it. A drain failure never
  breaks that request. In serverless the runtime may freeze
  before the background attempt finishes, so this is a fast path,
  not a guarantee.
- **Scheduled (reliable):** `/api/webhooks/drain` runs
  `processDueDeliveriesDb` over the persistent queue. A Vercel
  Cron Job calls it with `GET` once a day (`vercel.json`, `0 2 * * *` UTC).
  On the Hobby plan Vercel Cron Jobs run at most once a day, at
  any point inside the scheduled hour (02:00–02:59 UTC) — a retry
  can therefore wait up to a day for the next cron run; the inline
  drain covers the usual case, and the dead-letter rule (5
  attempts, then manual inspection) still applies. Vercel calls
  Cron Jobs a legacy feature it plans to migrate to Schedules.
- **Limits per run:** oldest first, at most 100 deliveries and 40
  seconds (10 and 10 for the inline drain). The rest stays pending
  for the next run. Two runs at once never send the same delivery.
- **Old events:** an event still undelivered after 7 days is
  dead-lettered with `last_error = 'expired'` instead of sent, so a
  queue that was paused does not replay old seal changes.
- **Auth:** the route accepts either `Authorization: Bearer
  $CRON_SECRET` (the standard Vercel cron mechanism — set
  `CRON_SECRET` to a random string of at least 16 characters in
  the Vercel project; Vercel sends it automatically on every cron
  invocation) or `x-webhook-drain-secret:
  $SPIRALID_WEBHOOK_DRAIN_SECRET` (manual calls and external
  schedulers). Both are compared in constant time; the route
  fails closed when the corresponding variable is unset. No
  secret is ever logged.
- **Responses:** `401` without a valid secret; `404` when
  webhooks are not configured (`SPIRALID_WEBHOOKS_ENABLED=1`
  plus at least one endpoint); `503` when no database is
  configured or the drain itself fails (the route never throws);
  `200` with `{ success: true, attempted, delivered,
  deadLettered, stillPending }` when the drain ran
  (`stillPending` is everything left in the queue). `GET` and
  `POST` behave the same.
- **External trigger:** any scheduler (or a manual call) can hit
  the same route more often than the daily cron, e.g. every 5
  minutes:

```sh
curl -X POST https://www.spiralid.com/api/webhooks/drain \
  -H "x-webhook-drain-secret: $SPIRALID_WEBHOOK_DRAIN_SECRET"
```

  Retries stay idempotent — receivers deduplicate by
  `Spiral-Idempotency-Key`.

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

### Verifying in the SDK

The SDK ships the same algorithm over WebCrypto
(`sdk/webhooks.ts`), so receivers in browsers and edge workers
verify identically to the server (`lib/webhooks.ts`):

```ts
import { verifyWebhookSignature } from "@spiral-id/sdk/webhooks";

const result = await verifyWebhookSignature({
  secret: process.env.SPIRAL_WEBHOOK_SECRET, // never log it
  rawBody: await request.text(), // raw bytes, exactly as received
  timestamp: request.headers.get("Spiral-Timestamp") ?? "",
  signature: request.headers.get("Spiral-Signature") ?? "",
});
if (!result.valid) return new Response("bad signature", { status: 401 });
// Then deduplicate by Spiral-Idempotency-Key before processing.
```

### Registering an endpoint (local config only, for now)

Endpoints are configured server-side via environment, never in
code: `SPIRALID_WEBHOOKS_ENABLED=1` plus
`SPIRALID_WEBHOOK_ENDPOINTS` as a JSON array of
`{"url": "https://…", "secret": "whsec_…"}` (HTTPS only; secrets
are kept in memory and stored hashed, like API keys). No endpoint
is registered today, and there is no management UI yet. The drain
that delivers to registered endpoints is `/api/webhooks/drain`
(see "Delivery drain" above); the remaining step before the first
real delivery is registering an endpoint.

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
