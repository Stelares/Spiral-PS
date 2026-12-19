# Functional Auth — Spiral ID (Preview / isolated, NOT production)

Status: implemented locally, typecheck/lint/build clean, all suites green.
**Not deployed to production. No prod config, credentials, or data changed.**

## What really works

### 1. Identity without a wallet (Spiral ID itself)
- An **identity** (`v2_identities`) is the person; login methods attach to it:
  wallet, Google, Apple, passkey, recovery codes. Methods are linked only
  by an authenticated, explicit link — **never auto-merged by email**.
  Email is stored only as a SHA-256 hash (collision notice only).
- **Wallet login unchanged** (regression suites green): signature + 30-day
  session, 7-day rotation, server-side revocation. A wallet-only session
  still works exactly as before.
- **Google / Apple sign-in: code complete, providers NOT configured.**
  Generic OIDC client (`lib/oidc.ts`): discovery, JWKS-verified id_tokens
  (RS256/ES256), state+nonce HMAC cookie, Apple signed client_secret JWT.
  With no env vars the start routes return **501** with the exact missing
  vars and a setup link — never a fake login. See
  `AUTH-CREDENTIALS-NEEDED.md` for the console steps (Google Cloud
  Console; Apple requires the **paid Developer Program, $99/yr**).
- **Passkeys / WebAuthn: implemented, no new dependency.** `lib/passkey.ts`
  verifies ES256/RS256 with `node:crypto` + a minimal vendored CBOR
  decoder. Registration + discoverable login, single-use 5-min challenges,
  counter replay protection, `none`/`packed` self-attestation only.
  Tested with a fake authenticator (21 checks) — **not yet verified with
  a real device passkey in a browser**.
- **Recovery codes:** 10 one-time codes, shown once, SHA-256 hashed,
  single-use; `POST /api/auth/recover` (5/min per identity).
- **Session protection:** same http-only signed cookie as wallet sessions
  (`spiral-session`, HS256, 30d, 7d rotation, per-token + revoke-all).
  Identity sessions carry `identityId`, `methods`, `isHumanVerified`.
- **Seal restoration:** a linked wallet address is stored **encrypted**
  (AES-256-GCM) on the linked account, so a returning Google/Apple/
  passkey sign-in restores the wallet address and the Verified Human
  seal. A social-only identity with no linked wallet stays unsealed.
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
  2026-12-18: Apple removed — Dev decision, no budget for Apple's
  paid Developer Program; see "Apple button removed" below).
  "Continue with Spiral ID" now runs the real flow to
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
| test-auth-identity | 11 passed, 0 failed, **7 skipped (no DATABASE_URL here)** |
| test-passkey | 21 passed, 0 failed |
| test-oidc | 38 passed, 0 failed |
| test-connect-e2e | 46 passed, 0 failed |
| test-connect (v1 stub) | 48 passed |
| test-credential | 9 passed |
| test-wallet-sign | 8 passed |
| **Auth subtotal** | **181 passed, 0 failed** |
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
Google/Apple start **501** (not configured), `/connect/demo` 200,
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
- Google/Apple start **501** in Preview (not configured — expected,
  see AUTH-CREDENTIALS-NEEDED.md).
- `/auth/sign-in` HTML contains all four methods (Wallet, Google,
  Apple, Passkey) plus "does NOT prove you are human" and
  "not configured yet". `/connect/demo` contains exactly the three
  buttons (Google/Apple/Spiral ID).
- Not exercised in Preview: DB-backed identity/passkey/Connect rules
  against the real Neon DB (the 7 skipped DB tests), real-device
  passkey ceremony, real-wallet Connect browser flow.

## What remains pending (not built / not proven)

1. **Google/Apple credentials** — see `AUTH-CREDENTIALS-NEEDED.md`.
   Without them the buttons honestly show "not configured yet".
2. **DB-backed rules unproven here** — identity link/no-merge,
   unlink-last, recovery single-use, revoke-all watermark, Connect
   code/token stores: implemented, unit-tested pure, but the 7 skipped
   DB tests need a real Postgres run (Preview with the Neon DB will
   exercise them; run the suites with `DATABASE_URL` set).
3. **Real-browser passkey ceremony** — fake authenticator only so far.
4. **Real-wallet browser flow** for Connect consent → callback — route/
   lib-level only; needs a browser-capable test or Dev's iPhone.
5. **Apple return URLs** do not support Preview hosts — Apple sign-in is
   testable on www/app only.
6. **Production deploy** — not done, needs a separate Dev decision.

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
  `AUTH-FUNCTIONAL.md`, `AUTH-CREDENTIALS-NEEDED.md`.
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
passkey/Google/Apple login at all.

Deeper gap found while fixing: **passkey registration required a
session** (`register-options` → 401 without one), so a wallet-less
new user could not create an account at all — the only creation
paths were a wallet signature or Google/Apple, both unconfigured.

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

## Apple callback POST fix (2026-12-18, local only, NOT published)

Audit for the Google/Apple credential work found a real bug:
`buildAuthorizeUrl` requests Apple with `response_mode=form_post`,
but `app/api/auth/oidc/[provider]/callback/route.ts` only exported
`GET` — Apple would POST the code and get **405**, so Apple sign-in
could never complete even with valid credentials. Fixed: the
callback now exports `POST` too, parsing `code`/`state`/`error`
from the form body (first-sign-in `user` JSON payload ignored;
only verified id_token claims are trusted) and sharing the GET
logic. Verified locally: `tsc` clean, oidc 38/38, passkey 24/24,
dev server POST to both callbacks returns 501 (provider not
configured — the handler runs; 405 is gone). `AUTH-CREDENTIALS-NEEDED.md`
was rewritten (short, mobile-friendly; stale Preview hosts removed;
passkey section corrected — signup works, it is not "coming soon").

Nothing published: delete the new files/routes and revert the changed
files. V1 wallet login is untouched in contract, so reverting is safe.
All new tables are additive (`CREATE TABLE IF NOT EXISTS`, `v2_`
prefix); no migration, no data deleted.

## Apple button removed from public UI (2026-12-18, Preview only)

Dev decision: no Sign in with Apple now — no budget for Apple's paid
Developer Program (US$ 99/yr). The "Continue with Apple" button was
removed from `/auth/sign-in` (login + create modes), the "Link Apple"
buttons from `/auth/account`, and the Apple button from the
`/connect/demo` demo (now exactly two buttons: Google + Spiral ID).
Wallet, Passkey and Google are untouched. The Apple integration code
is preserved untouched for future activation: `lib/oidc.ts` (Apple
provider, signed client_secret), the OIDC start/callback routes, and
the env handling (`APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
`APPLE_PRIVATE_KEY`). The Apple start route still returns 501
`PROVIDER_NOT_CONFIGURED` if hit directly — it is just no longer
offered in the UI. To re-enable: restore the three button blocks
(this commit's diff) and set the Apple env vars; no code rewrite needed.
