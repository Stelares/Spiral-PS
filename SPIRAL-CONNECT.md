# Spiral Connect — Design & Demo (Roadmap §3, local/dev only)

Status: **the pure helpers + demo in this file are dev/test only; the
production Connect implementation exists separately** — the real
OAuth2/OIDC server (`lib/connect-server.ts`: DB-backed codes, token
endpoint issuing Ed25519 access + ID tokens, rotating refresh tokens,
`/userinfo`, `/revoke`, `/logout`) is documented in
`AUTH-FUNCTIONAL.md` and published to production 2026-12-18
(`dpl_3Rq3gtnJHiVuT2LLgthc4NNeqThr`). This file stays the companion
for the pure helpers (`lib/connect.ts`), the demo page
(`app/connect/demo/`, no real tokens issued) and the design notes.

## Protocol: OAuth 2.0 / OpenID Connect, Authorization Code + PKCE

No invented protocol. The flow is the standard one:

1. Client builds an authorization request with `response_type=code`,
   `client_id`, a registered `redirect_uri`, `scope`, fresh `state`
   and `nonce`, and a PKCE `code_challenge` (S256).
2. User consents to granular scopes at Spiral ID.
3. An authorization code returns **only** to the registered redirect
   URI. The code is single-use, TTL 10 minutes, bound to the
   `code_challenge` and the `redirect_uri`.
4. Client exchanges the code at the token endpoint, proving possession
   of the `code_verifier`. The token endpoint is a **stub** in this
   step — it redeems and consumes the code but issues no token.

## What `lib/connect.ts` provides (pure, tested)

| Piece | Implementation |
| --- | --- |
| PKCE | `generateCodeVerifier()` (43 chars), `codeChallengeS256()` (SHA-256, base64url), `isValidCodeVerifier()`. RFC 7636 test vector passes. |
| state / nonce | `generateState()` / `generateNonce()` (32 random bytes), `statesMatch()` (constant-time compare). |
| Redirect allowlist | `DEFAULT_CONNECT_REDIRECTS` — localhost dev callbacks + `app`/`www.spiralid.com` callbacks. `isAllowedRedirectUri()` requires **exact string match** against a registered URI, https except localhost http, no embedded credentials. Lookalikes (`spiralid.com.evil.com`), userinfo tricks (`spiralid.com@evil.com`), different paths, appended queries and unregistered subdomains are all rejected. |
| Scopes | `openid`, `profile-minimal`, `verified_human`, `score_band`, `basic_verified`. `parseScopes()` rejects unknown scopes (not silently drops them) and requires `openid`. **Wallet address and exact score are not scopes** — they cannot be requested, consented to, or released. `SCOPE_CLAIMS` maps each scope to its claims (`sub`; `preferred_handle`; `verified_human`; `basic_verified`; `score_band`). `verified_human` in a Connect token means the user currently holds the Verified Human seal (score 50+, fresh human check, wallet active 90+ days — or the grandfathered legacy seal), read fresh from the DB at consent time, see lib/verification.ts. `basic_verified` means the user currently holds **Basic Verified** — an authenticated account (Google / passkey sign-in) plus a fresh human check, valid 30 days. It is NOT the Verified Human seal and must never be read as one; it is the only claim a wallet-free identity can carry. |
| Pairwise pseudonym | `connectSubject(passId, clientId)` reuses the credential pairwise logic (`pairwisePseudonym` in `lib/credential.ts`): stable per (pass, client), unlinkable across clients. A wallet-free identity consents with the pairwise subject for (identity id, client) instead (`connectSubjectForIdentity`) — it differs from the pass-based subject the same person gets after linking a wallet, so a client sees a new `sub` at that point and cannot link the two from the subject alone. Without a pass there is no wallet score and no handle to release, so `score_band` and `profile-minimal` are dropped from the grant even when requested — a claim that does not exist is never released as a value. |
| Authorization codes | In-memory `Map`, TTL 10 min (`AUTHORIZATION_CODE_TTL_MS`), `issueAuthorizationCode()` / `redeemAuthorizationCode()`. The code is deleted **before** validation returns, so a replay never verifies twice. Redemption checks expiry, redirect binding, PKCE verifier and the revocation list. |
| Revocation | In-memory set (`revokeAuthorization()` / `isAuthorizationRevoked()`), checked at redemption. Production design: a DB table mirroring `v2_revoked_credentials` (`subject_hash`, `client_id`, `revoked_at`, `expires_at`) — not built here. |
| Token exchange | `exchangeAuthorizationCodeStub()` — validates and consumes the code, returns `{ stub: true, tokenIssued: false, grant, note }`. No access/ID token exists until a production token endpoint (DB-backed code store, signing key, client registry) is built. |

## Demo page — `app/connect/demo`

Reuses the site's page styles (`wrap page signature-page`,
`page-hero`, `card`, `btn`). **Exactly two buttons**, in
`components/ConnectDemo.tsx`:

1. **Continue with Google** — integrator option (placeholder). No
   Google provider is built, no Google API is called. The note shown
   explains the integrator must configure its own Google OAuth client
   and redirect URI; Spiral ID never sees Google credentials.
2. **Continue with Spiral ID** — runs the local PKCE demo flow
   entirely in the browser (WebCrypto: verifier, S256 challenge, state,
   nonce) and shows the authorization URL that *would* be used. **No
   request is sent anywhere.**

The page is `robots: noindex` and states it is a demo in the copy.

## Passkeys / WebAuthn — implemented (functional auth, 2026-12-18)

Supersedes the stub above. Real implementation in `lib/passkey.ts`
(ES256/RS256, `node:crypto`, vendored CBOR decoder, no new dep) +
routes `app/api/auth/passkey/*` + `components/PasskeyButtons.tsx`.
RP ID is derived from the request host (`spiralid.com` for
`*.spiralid.com`, `localhost` locally). Resident key preferred,
user verification preferred, attestation `none`, `packed`
self-attestation only. Challenges single-use, 5-min TTL, hashed.
21/21 tests pass (`scripts/test-passkey.ts`, fake authenticator);
**real-device browser ceremony is still untested.** Passkeys are a
login method, never proof of humanity. `passkeyStatus()` in
`lib/connect.ts` now returns `{ status: "implemented", supported:
true }` — the old `"pending-decision"` stub (and the unused stub
types) were removed in the Stage 8 evolution, and
`scripts/test-connect.ts` asserts the implemented status.

## Consent — per-scope (Stage 8 evolution, 2026-12-18)

The authorize page (`app/connect/authorize/page.tsx`) shows one
checkbox per requested scope (checked by default; `openid` is
disabled-checked — the sign-in itself, always granted). The consent
route (`POST /api/connect/consent`) narrows the grant with
`narrowScopes()` (`lib/connect.ts`): the issued code carries only
the scopes the user left checked — a subset of the request, never
a superset. Tampered `granted_scope` values (unrequested or
unknown scope names) are dropped, so a tampered form cannot widen
the grant. Browsers submit neither unticked nor disabled boxes, so
a form with no `granted_scope` fields means every optional
permission was left off: the grant is `openid` only. Tests:
`scripts/test-connect-consent.ts` (consent, token, refresh and
userinfo routes) and
`scripts/test-connect.ts` (5 `narrowScopes` checks: subset,
openid always kept, tampered values dropped, dedupe, empty grant
→ openid only).

## Refresh-token reuse detection (Stage 8 evolution, 2026-12-18)

`refreshTokens()` in `lib/connect-server.ts` now treats a replayed
already-rotated refresh token as compromise (OAuth 2.0 Security
BCP §4.12.2): the whole token family for that subject is revoked,
not just the presented token. Trade-off, stated in the code: a
client that retries a refresh after a lost response (rotation
succeeded, reply never arrived) finds the family revoked and must
sign the user in again. Test:
`scripts/test-connect-e2e.ts` — replaying the rotated token fails
with `invalid_grant` AND the replacement token is dead too.

## Current claims on refresh

A refresh reads the person's current state (Verified Human, Basic
Verified, score band, handle) and puts that in the new access and ID
tokens; it does not repeat what was true at sign-in. The code and the
refresh token carry an encrypted reference to the pass or identity
the subject came from (inside the existing `claims` JSON, so there is
no schema change). It is never a claim and never leaves the server.

- State cannot be read: `503 temporarily_unavailable`. The presented
  refresh token is not spent; retry with the same one.
- The pass or identity no longer exists: `invalid_grant`.
- Refresh tokens issued before this existed have no reference. They
  keep working with the claims they were issued with, but rotating
  them does not extend their expiry, so they end within 30 days of
  their last issue and the next sign-in replaces them.

Access tokens and `/userinfo` still show the state at the moment the
access token was issued (up to one hour). Clients that need a fresher
answer should refresh.

Tests: `scripts/test-connect-consent.ts` (no database) and
`scripts/test-connect-refresh-db.ts` (local Postgres only).

## Pending (needs Dev / a later step)

- Developer panel to register applications + redirect URIs (test env
  first); client registry with secrets.
- ~~Production token endpoint: DB-backed code store, ID/access token
  signing (Ed25519/JWKS, same pattern as credentials), refresh +
  revocation, `/userinfo`.~~ **Done and live since 2026-12-18**
  (`lib/connect-server.ts`, see `AUTH-FUNCTIONAL.md`).
- DB revocation table for authorizations (design above).
- ~~Consent screen UI (real grant/deny, per-scope).~~ **Done (Stage 8,
  2026-12-18):** per-scope consent with `narrowScopes()` — live.
- Google: explicitly **not** Spiral ID's to build — integrators
  configure their own provider.
- Passkeys: implemented (see above); remaining is the real-device
  browser ceremony test + recovery story wording (deleting the last
  passkey never strands the account — wallet sign-in remains).
- Security review of the full flow before any test-env launch
  (redirect, replay, consent, revocation cases are already covered by
  `scripts/test-connect.ts` — 55 checks — and `test-connect-e2e.ts`
  — 47 checks).
