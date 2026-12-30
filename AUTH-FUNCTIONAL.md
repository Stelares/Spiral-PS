# Functional Auth — Spiral ID (published to production 2026-12-18)

Status: published to production 2026-12-18 ~07:09 -03 (`dpl_3Rq3gtnJHiVuT2LLgthc4NNeqThr`); Google activated ~14:27 -03; P0 auth fix published ~12:59 -03 (`dpl_6VyVXvAQFD6penJYHir8oLRXAYDV`). Typecheck/lint/build clean, all suites green.

## What really works

### 1. Identity without a wallet (Spiral ID itself)
- An **identity** (`v2_identities`) is the person; login methods attach to it:
  wallet, Google, passkey, recovery codes. Methods are linked only
  by an authenticated, explicit link — **never auto-merged by email**.
  Email is stored only as a SHA-256 hash (collision notice only).
- **Wallet login unchanged** (regression suites green): signature + 30-day
  session, 7-day rotation, server-side revocation. A wallet-only session
  still works exactly as before.
- **Google sign-in: implemented and ACTIVE in production since 2026-12-18 ~14:27 -03** (Google Cloud project `spiral-id-518116`).
  Generic OIDC client (`lib/oidc.ts`): discovery, JWKS-verified id_tokens
  (RS256), state+nonce HMAC cookie. With no env vars (e.g. a fresh
  environment) the start route returns **501** with the exact missing
  vars and a setup link — never a fake login. See
  `spiral-id-v2-internal-notes/AUTH-CREDENTIALS-NEEDED.md` for the console steps (Google Cloud
  Console, free).
- **Passkeys / WebAuthn: implemented, no new dependency.** `lib/passkey.ts`
  verifies ES256/RS256 with `node:crypto` + a minimal vendored CBOR
  decoder. Registration + discoverable login, single-use 5-min challenges,
  counter replay protection, `none`/`packed` self-attestation only.
  ES256 signatures are ASN.1 DER, as WebAuthn requires. A passkey signs
  in only while it is linked to its identity; unlinking the method
  removes the stored credentials in the same transaction.
  Tested with a fake authenticator, with requests recorded from Chrome
  (`scripts/test-passkey.ts`, in CI) and in a real Chrome with a virtual
  authenticator (`scripts/e2e-passkey-browser.ts`, local server and
  database). A physical device has not been tested.
  `scripts/e2e-account-changes-browser.ts` covers account changes the
  same way; `scripts/test-account-changes.ts` covers the routes in CI.
- **Recovery codes:** 10 one-time codes, shown once, stored as peppered
  HMAC-SHA256, single-use, valid 1 year. `/auth/recover` (linked from
  sign-in) asks only for the code; `POST /api/auth/recover` finds the
  identity from it (10/min per IP).
- **Session protection:** same http-only signed cookie as wallet sessions
  (`spiral-session`, HS256, 30d, 7d rotation, per-token + revoke-all).
  Identity sessions carry `identityId`, `methods`, `isHumanVerified`.
- **Recent sign-in for account changes:** adding or removing a sign-in
  method, and generating recovery codes, needs a sign-in from the last
  15 minutes (`lib/recent-sign-in.ts`); otherwise the API answers 403
  `RECENT_AUTH_REQUIRED` and the page offers `/auth/confirm`. That page
  confirms with a method already linked to the account, without signing
  out, and returns to where the user was. `SessionData.createdAt` is the
  last real sign-in: linking a method and the 7-day rotation keep it
  (Connect's `auth_time` uses it too); `issuedAt` is when the token was
  minted. Someone with no method left to confirm with is let through.
- **Unlinking ends other sessions:** removing any method signs the
  identity out everywhere else and gives this browser a new session
  without that method's data. The page says so before confirming.
- **Seal restoration:** a linked wallet address is stored **encrypted**
  (AES-256-GCM) on the linked account, so a returning Google/
  passkey sign-in restores the wallet address and the Verified Human
  seal (seal rule = bar A: score ≥ 50 + fresh human check + wallet ≥ 90
  days — see `lib/verification.ts` and `TRUST-ENGINE.md`). A social-only
  identity with no linked wallet stays unsealed.
- **Data control:** `/auth/account` — list/unlink linked methods (last
  method cannot be unlinked), link a wallet, generate recovery codes,
  sign out / sign out everywhere.
- **Honest scope, everywhere in copy:** social login and passkeys prove
  access, **never humanity**. No seal is ever granted from social or
  passkey login alone.

### 2. Spiral Connect for integrators (end-to-end)
- Real OAuth2/OIDC: Authorization Code + PKCE S256, consent page
  (Approve/Deny, plain-English scopes), DB-backed single-use codes
  (10-min TTL, consumed before validation), token endpoint issuing
  Ed25519 **access + ID tokens** (JWKS-verified) + rotating opaque
  **refresh tokens** (30d), `/userinfo` (only granted claims),
  `/revoke` (RFC 7009-ish), `/logout` (session + refresh revocation),
  `/.well-known/openid-configuration`.
- Demo (`/connect/demo`) keeps **exactly two buttons** (since
  2026-12-18). "Continue with Spiral ID" now runs the real flow to
  `/connect/callback`, which exchanges the code and shows verified
  ID-token claims (sub, verified_human, score_band) — never
  wallet/exact score. Google there is an **integrator placeholder**:
  it becomes real only when the integrator configures its own
  provider; Spiral ID builds no Google provider.
- Client: public test client `spiral-demo` (PKCE-only, registered
  redirects: localhost + www.spiralid.com callbacks, plus
  `CONNECT_DEMO_REDIRECT_URIS`).

## Tests — real results (local, 2026-12-18)

| Suite | Result |
|---|---|
| test-auth-identity | 12 passed, 0 failed, **7 skipped (no DATABASE_URL here)** |
| test-passkey | 24 passed, 0 failed |
| test-oidc | 33 passed, 0 failed |
| test-connect-e2e | 47 passed, 0 failed |
| test-connect (v1 stub) | 55 passed |
| test-credential | 9 passed |
| test-wallet-sign | 8 passed |
| **Auth subtotal** | **188 passed, 0 failed** |
| Regression: score / social / discord / stripe / zk / trust-engine / shield / reputation / sdk / pass-qr / p1p2-fixes | 10 + 76 + 32 + 13 + 11 + 67 + 22 + 21 + 15 + 32 + 37 = **336 passed, 0 failed** |
| `tsc --noEmit` | clean |
| `eslint` (auth files) | 0 errors, 1 pre-existing warning (`window.location.href` in ConnectDemo — documented, router cannot reach a route handler) |
| `next build` | clean; routes include `/auth/sign-in`, `/auth/account`, `/connect/authorize`, `/connect/callback`, `/connect/demo` |

Negative cases covered: wrong audience/issuer/nonce, expired/replayed
auth code, wrong PKCE verifier, wrong redirect_uri, revoked refresh
token, consent denied, unknown scope, tampered ID token, passkey wrong
challenge/origin/rpIdHash, replayed counter, reused challenge, tampered
signature, expired challenge, linking without auth, email-collision
attempt (separate identity, never merged), unlink-last-method refused,
recovery-code reuse.

Live dev-server smoke test (port 3102, no DB): `/auth/sign-in` 200,
`/auth/account` 307 → sign-in when signed out, OIDC discovery 200,
Google start **501** (not configured), `/connect/demo` 200,
`/api/auth/me` 200. `/api/health` 503 locally is pre-existing (no DB
configured in this environment → database "down" → degraded).

## Isolated Preview verification (2026-12-18, deployment dpl_3LPtftuq4jWBDFuNteiKJBemxZ54)

- Preview URL: https://code-k4o4lxjlz-dev-res.vercel.app (Preview only,
  Vercel Authentication protected; NOT production, NOT promoted).
- `/api/health` 200 **healthy** — database **up** (1138 ms, real Neon
  read), rpc up, rateLimit redis up. This also proves the DB-backed
  auth tables' host connection works with verified TLS and no extra CA.
- Routes 200: `/`, `/auth/sign-in`, `/connect/demo`, `/giveaway`,
  `/explorer`, `/sitemap.xml`, `/.well-known/openid-configuration`,
  `/api/verify/demo` (demo pass 0.92, Verified Human).
- Google start **501** in Preview (not configured — expected,
  see spiral-id-v2-internal-notes/AUTH-CREDENTIALS-NEEDED.md).
- `/auth/sign-in` HTML contains all three methods (Wallet, Google,
  Passkey) plus "does NOT prove you are human" and
  "not configured yet". `/connect/demo` contains exactly the two
  buttons (Google/Spiral ID).
- Not exercised in Preview: DB-backed identity/passkey/Connect rules
  against the real Neon DB (the 7 skipped DB tests), real-device
  passkey ceremony, real-wallet Connect browser flow.

## What remains pending (not built / not proven)

1. **Google credentials — DONE 2026-12-18 ~14:27 -03** (active in
   production; `spiral-id-v2-internal-notes/AUTH-CREDENTIALS-NEEDED.md` kept as rotation/re-setup
   reference).
2. **DB-backed rules unproven here** — identity link/no-merge,
   unlink-last, recovery single-use, revoke-all watermark, Connect
   code/token stores: implemented, unit-tested pure, but the 7 skipped
   DB tests need a real Postgres run (Preview with the Neon DB will
   exercise them; run the suites with `DATABASE_URL` set).
3. **Real-browser passkey ceremony** — DONE in Chrome with a virtual
   authenticator (2026-12-29); a physical device is still untested.
4. **Real-wallet browser flow** for Connect consent → callback — route/
   lib-level only; needs a browser-capable test or Dev's iPhone.
5. **Production deploy — DONE 2026-12-18 ~07:09 -03**
   (`dpl_3Rq3gtnJHiVuT2LLgthc4NNeqThr`); Google activation and the P0
   auth fix followed the same day.

## Files

- New: `lib/auth-identity.ts`, `lib/passkey.ts`, `lib/oidc.ts`,
  `lib/connect-server.ts`, `app/auth/sign-in/page.tsx`,
  `app/auth/account/page.tsx`, `app/auth.css`,
  `components/AccountClient.tsx`, `components/PasskeyButtons.tsx`,
  `app/connect/authorize/page.tsx`, `app/connect/callback/page.tsx`,
  `app/api/auth/oidc/**`, `app/api/auth/passkey/**`,
  `app/api/auth/{linked,recovery-codes,recover,link/wallet}`,
  `app/api/connect/{authorize,consent,token,userinfo,revoke,logout}`,
  `app/.well-known/openid-configuration/route.ts`,
  `scripts/test-{auth-identity,passkey,oidc,connect-e2e}.ts`,
  `AUTH-FUNCTIONAL.md`, `spiral-id-v2-internal-notes/AUTH-CREDENTIALS-NEEDED.md`.
- Changed: `lib/session.ts` (identity claims, pure token helpers,
  rotation preserves claims), `lib/credential.ts` (one additive export
  `connectSigningKey()`), `lib/auth-identity.ts` (encrypted wallet
  secret on linked accounts), `app/auth/sign-in/page.tsx` (real passkey
  button), `app/api/auth/passkey/{register,register-options,login}`,
  `app/api/auth/oidc/[provider]/callback` (seal restoration),
  `app/api/auth/link/wallet` (encrypted secret), `components/ConnectDemo.tsx`,
  `app/connect/demo/page.tsx`, `app/layout.tsx` (auth.css),
  `.env.example` (OIDC var names only).
- Untouched: wallet verify flow, score/selo V1, Trust Engine V2
  (parallel, inactive), visual design system, production data.

## P0 fix — auth discoverability (2026-12-18, Preview only)

Independent verification proved the earlier "login is live" report
wrong in the way that matters: the auth page existed at
`/auth/sign-in` (200 in production) but **nothing linked to it** —
the header's only logged-out CTA was "Get Verified" → `/verify`
(wallet humanity flow), and `/sign-in` — the URL every visitor
tries first — returned **404**. Worse, the dashboard guard sent
logged-out visitors to `/verify?return=app`, which has no
passkey/Google login at all.

Deeper gap found while fixing: **passkey registration required a
session** (`register-options` → 401 without one), so a wallet-less
new user could not create an account at all — the only creation
paths were a wallet signature or Google, both unconfigured.

Fix (Preview `dpl_7aza6ecTS7kpTJPWtMxz8cHkAtAq`,
https://code-5ji1ugwtc-dev-res.vercel.app, NOT in production):

- Header (logged out): **Sign In** (`/sign-in`) + **Create Account**
  (`/sign-in?mode=create`) in the nav, next to Get Verified.
  Footer: same links. Get Verified stays the wallet humanity flow.
- `/sign-in` alias route: 307 to `/auth/sign-in`, query preserved.
- New wallet-less signup: `POST /api/auth/passkey/signup-options`
  (mints a fresh identity, binds the challenge to it, no session
  needed) + `POST /api/auth/passkey/signup` (verifies attestation,
  links the passkey, mints the session, returns one-time recovery
  codes). `PasskeySignupButton` ("Create a passkey") on
  `/auth/sign-in?mode=create`. A passkey never proves humanity.
- `/auth/sign-in` now honours `mode=create` and a safe `return`
  allowlist (`/dashboard` → app root, `/auth/account`, `/`) for
  passkey login/signup; Connect authorize returns unchanged; anything
  else is ignored (no open redirect).
- Dashboard guard: logged-out visitors now go to
  `/sign-in?return=/dashboard` instead of `/verify?return=app`.

Verification: `tsc` clean, `eslint` clean, `next build` clean
(`/sign-in` in route table), passkey suite 24/24 (3 new signup
tests), full regression 540 checks, 0 failed (see report). Local server:
home HTML contains Sign In + Create Account links; `/sign-in` 307;
`/auth/sign-in` 200 with "Create a passkey" in create mode;
`/dashboard` logged-out 307 → `/sign-in?return=/dashboard`;
`/api/auth/me` → session null; `/api/api-keys` → 401;
signup-options without Origin → 403, with Origin but no local DB →
503 `DB_UNAVAILABLE` (expected locally; Preview has Neon).
Preview deployment confirmed READY via Vercel API, but the Preview
is behind Vercel SSO protection for curl, so Preview HTTP and the
real-browser passkey ceremony still need a logged-in browser check
(parent agent) — NOT claimed as verified here.

> Apple Sign-In removed entirely 2026-12-19 by Dev's decision (paid Developer Program, US$ 99/yr) — provider code, routes, env vars, tests and docs deleted; recoverable from git history if ever wanted back.
