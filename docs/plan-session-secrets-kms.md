# Session secrets / KMS separation — assessment + migration plan

Item 11 of the "faça tudo" pass (2026-12-27). Status: **assessment only —
nothing implemented, nothing deployed, no secret rotated, set or deleted.**
No env var value was read, printed or copied anywhere in this assessment;
env var NAMES only, below.

## 1. Current state, verified in code (2026-12-27)

Local tree: `~/workspace/spiral-id-v2/`. There is no `lib/auth.ts`;
session logic lives in `lib/session.ts`.

### 1.1 Session tokens — JWE, with a legacy JWS branch still live

- `lib/session.ts`: new tokens are JWE (`jose` `EncryptJWT`, `alg: "dir"`,
  `enc: "A256GCM"`). The encryption key is HKDF-SHA256 derived from
  `SESSION_SECRET` with salt `"spiral-id"`, info `"session-encryption-v1"`
  (`sessionEncryptionKey`). The raw secret is never used to encrypt.
- Legacy HS256 JWS tokens are still accepted in `parseSessionToken`
  (`jwtVerify` with the raw `SESSION_SECRET`), **only when `iat` predates
  `SESSION_LEGACY_JWT_CUTOFF_MS` = 2026-12-31T00:00:00Z**. A legacy token
  with `iat` at/after the cutoff is rejected (new code mints JWE only).
  Legacy tokens are re-issued as JWE on rotation.
- `SESSION_LEGACY_JWT_REMOVAL_DATE = "2027-01-31"` — after that date no
  genuine legacy token can still be valid (minted before 2026-12-31 +
  30-day max life = expired by 2027-01-30). The removal is a pure code
  deletion; see step 4.
- Sessions: 30-day absolute life, rotation every 7 days
  (`SESSION_ROTATION_INTERVAL_SECONDS`), server-side revocation via jti
  denylist + revoke-all watermarks. Rotation re-issues with the same
  claims and never drops an identity session back to wallet-only.

### 1.2 Where SESSION_SECRET is still shared (8 references)

`SESSION_SECRET` is the single root secret for six concerns. The derived
keys are cryptographically distinct (different HKDF info strings), so a
leaked *derived* key does not compromise the others — but a leaked
*raw* `SESSION_SECRET` compromises all six at once, and rotating it
invalidates all six at once:

| # | Concern | File | How it uses SESSION_SECRET |
|---|---------|------|----------------------------|
| 1 | Session JWE key + legacy JWS verify | `lib/session.ts:155,163,241,247` | HKDF `session-encryption-v1`; raw secret for legacy `jwtVerify` |
| 2 | Field-encryption KEK fallback | `lib/crypto.ts:150` (`secretCandidates("field-encryption")`) | Fallback KEK candidate after `SPIRALID_ENCRYPTION_KEY` / `_PREVIOUS` |
| 3 | API-key pepper fallback | `lib/crypto.ts:158` (`secretCandidates("api-key-pepper")`) | Fallback pepper after `SPIRALID_API_KEY_PEPPER` / `_PREVIOUS` |
| 4 | Connect client-secret pepper fallback | `lib/crypto.ts:167` (`secretCandidates("connect-client-pepper")`) | Fallback pepper after `SPIRALID_CONNECT_CLIENT_PEPPER` / `_PREVIOUS` |
| 5 | Credential verify-only fallback | `lib/crypto.ts:171` (`secretCandidates("credential-verify")`) | Verify-only candidate after the dedicated signing keys |
| 6 | Stripe guild-checkout token HMAC | `lib/stripe.ts:124` | HKDF `guild-checkout-v1`, 2-hour TTL |
| 7 | OIDC state/nonce HMAC | `lib/oidc.ts:302` | Raw secret, 10-minute TTL |

### 1.3 Already separated (do not touch)

These concerns already have dedicated keys with a `_PREVIOUS`
dual-accept rotation pattern — the pattern step 1 copies:

- `SPIRALID_ENCRYPTION_KEY` (+ `_PREVIOUS`) — field encryption, primary
  since the 2026-12-15 autonomy round (`lib/crypto.ts`, `SECURITY.md`).
- `SPIRALID_API_KEY_PEPPER` (+ `_PREVIOUS`) — `spiral_live_…` key hashing
  (`lib/api-keys.ts`).
- `SPIRALID_CONNECT_CLIENT_PEPPER` (+ `_PREVIOUS`) — Connect client
  secrets (`lib/connect-server.ts`).
- `SPIRALID_CREDENTIAL_SIGNING_KEY` (+ `_PREVIOUS`) — Ed25519 credential
  + Connect token signing. **Signing uses ONLY this key; in production a
  missing dedicated key throws instead of falling back to
  `SESSION_SECRET`** (`lib/credential.ts:signingSecrets`). This is the
  one concern already fully separated, including fail-closed.

### 1.4 Legacy branches still present

- **Legacy session JWS** — `lib/session.ts:247` (`jwtVerify` fallback).
  Removal date **2027-01-31** (step 4).
- **`SPIRAL_ID_SECRET` (pre-rebuild)** — decrypt/verify-only candidate,
  gated by `SPIRALID_LEGACY_SECRETS` (`"0"` disables it), in
  `lib/crypto.ts:143` via `secretCandidates` (field-encryption,
  api-key-pepper, credential-verify). It can no longer mint or validate
  sessions (`lib/session.ts` uses `SESSION_SECRET` only). Removal date
  **2027-06-18** (`LEGACY_SECRET_REMOVAL_DATE`, single source in
  `lib/crypto.ts:36`). Per `SECURITY.md` it was deleted from Vercel on
  2026-12-17 and confirmed absent from the env-var list then.
- **Legacy shared `SPIRALID_API_KEY`** — only use is `lib/http.ts:72`
  (`hasApiKey`); no id, no scope, no per-key revocation. Deprecated,
  logs one warning per process while configured, removal date
  **2027-06-18** (step 5). `spiral_live_…` keys are the supported path.

### 1.5 KMS

Not implemented. `SECURITY.md` ("KMS/HSM — technical plan") sets the
trigger: **first enterprise customer, regulatory requirement, or team
growth beyond one operator**. None has fired (2026-12-26 audit: Stripe
livemode 0 customers / 0 charges / US$0 revenue). The code is already
shaped for it: envelope encryption with a versioned format (`enc:v1:` →
add `enc:v2:` for KMS-wrapped DEKs), and `lib/crypto.ts` is the only
file that changes. KMS is step 6, not now.

### 1.6 Vercel env vars — NOT re-verified live (see §4)

The Vercel MCP toolset available to this agent has **no list-env-vars
tool** — only `create_project_env` / `edit_project_env`, both writes,
and this task forbids setting any env var. `get_project` confirms the
project `code-id` (team `dev-res`) exists; it does not return env vars.
Last recorded state (`SECURITY.md`, 2026-12-15 autonomy round):
`SPIRALID_ENCRYPTION_KEY`, `SPIRALID_API_KEY_PEPPER` and
`SPIRALID_CREDENTIAL_SIGNING_KEY` were set on Vercel (Production +
Preview, type `sensitive`, CSPRNG-generated, passed only inside the
connector call); `SPIRAL_ID_SECRET` was deleted 2026-12-17 and confirmed
absent. Treat that as the last record, not a live verification — step 0
closes the gap from the dashboard.

## 2. Judgment: why nothing was implemented now

Separation is **implementable safely, but not as a one-shot edit in this
pass**, for four reasons:

1. **No deploy allowed in this task, and nothing counts as done until
   verified live in production.** A session-code change that cannot be
   deployed and tested in Dev's own login flow would be unverified
   code on the highest-blast-radius path in the app.
2. **`SESSION_SECRET` has no `_PREVIOUS` dual-accept mechanism** (unlike
   the four dedicated keys in §1.3). Rotating it in place today would
   invalidate **every** session immediately — all users logged out at
   once, with no graceful path — and simultaneously break the
   field-encryption, API-key-pepper, Connect-pepper and credential-verify
   fallbacks. The safe version needs a dual-accept code change + two
   deploys + a 30-day soak (step 1). That is a plan, not a quick fix.
3. **The legacy-JWT removal date has not arrived.** Deleting the JWS
   branch today would log out every user still holding a pre-rollout
   legacy token (valid until up to 2027-01-30). It must wait for
   2027-01-31 (step 4).
4. **The KMS trigger has not fired** (§1.5). Per-concern env-var
   separation is the right next step; KMS is premature spend and
   complexity for a one-operator, zero-customer service.

## 3. Migration plan (in order)

Conventions for every step: values are generated with a CSPRNG and
passed only inside the Vercel connector call or dashboard — never in
chat, code or this repo. Each step is verified with `npm run typecheck`
(`tsc --noEmit`) + `npm run build` locally, then a Vercel deploy, then a
live check in production (login → dashboard → rotate → logout on a real
session). Rollback for every deploy step is **redeploy the previous
production deployment in Vercel** (each step is written so the previous
deployment still accepts everything the new one does, except where
noted).

### Step 0 — Close the env inventory gap (now, no code, no deploy)

- In Vercel → project `code-id` → Settings → Environment Variables,
  list env var **names** for Production and Preview and confirm which of
  these exist where: `SESSION_SECRET`, `SPIRALID_ENCRYPTION_KEY`,
  `SPIRALID_ENCRYPTION_KEY_PREVIOUS`, `SPIRALID_API_KEY_PEPPER`,
  `SPIRALID_API_KEY_PEPPER_PREVIOUS`, `SPIRALID_CREDENTIAL_SIGNING_KEY`,
  `SPIRALID_CREDENTIAL_SIGNING_KEY_PREVIOUS`,
  `SPIRALID_CONNECT_CLIENT_PEPPER`,
  `SPIRALID_CONNECT_CLIENT_PEPPER_PREVIOUS`, `SPIRALID_API_KEY`,
  `SPIRALID_LEGACY_SECRETS`. Confirm `SPIRAL_ID_SECRET` is still absent.
- **Rollback:** n/a (read-only). **Dev input:** none — dashboard read.

### Step 1 — Separate the session key (the main step)

Goal: sessions stop depending on the shared `SESSION_SECRET`.

1a. **Code (deploy 1):** introduce `SPIRALID_SESSION_ENCRYPTION_KEY`
(+ `_PREVIOUS` support) in `lib/session.ts`, following the exact
`_PREVIOUS` pattern in `lib/crypto.ts` / `lib/credential.ts`:
- `signSessionToken` encrypts with the dedicated key (HKDF info
  `"session-encryption-v1"` unchanged, so the format does not change).
- `parseSessionToken` tries the dedicated key first, then
  `SESSION_SECRET` as a **decrypt-only** fallback (JWE path), and keeps
  the legacy JWS branch untouched until step 4.
- New env var set in Vercel (Production + Preview) **before** the deploy
  that reads it; if it is absent, fail closed in production exactly as
  `secretKey()` does today for `SESSION_SECRET`.
- **Rollback:** redeploy the previous deployment. Old sessions still
  decrypt: the new code accepts `SESSION_SECRET`-encrypted tokens, and
  the old code accepts tokens minted by the new code only if they were
  minted under `SESSION_SECRET` — during the soak window most live
  sessions are still `SESSION_SECRET` ones, so a rollback within the
  first days costs nothing; after most sessions have rotated to the new
  key, a rollback would log out users whose tokens were minted under
  the new key. Mitigation: keep the rollback window short, or accept a
  re-login for the rotated minority. This is the one step whose rollback
  is not perfectly clean, and it must be said in the deploy note.

1b. **Soak 30 days** (one full session lifetime; rotation re-issues
every 7 days, so every active user rotates onto the new key within a
week of their next visit). Monitor: no spike in `parseSessionToken`
nulls / login failures in runtime logs.

1c. **Code (deploy 2):** remove the `SESSION_SECRET` decrypt fallback
from the session path. `SESSION_SECRET` remains only for the purposes
in steps 2–3 until they move.
- **Rollback:** redeploy the deploy-1 build. Safe: deploy-1 code still
  accepts both keys, so no session is stranded.

### Step 2 — Remove SESSION_SECRET from the other candidate lists

Only after step 1c is live and soaked (so a `SESSION_SECRET` rotation
can no longer strand sessions):

- `secretCandidates("field-encryption")`: drop the `SESSION_SECRET`
  fallback. Safe already today in practice — `SPIRALID_ENCRYPTION_KEY`
  is primary and every `enc:v1:` value minted since 2026-12-15 uses it
  — but verify first: any pre-2026-12-15 ciphertext that only decrypts
  under the session secret would become unreadable. Check by attempting
  decrypt with the dedicated key only (a script over the rows that hold
  `enc:v1:` values; sign-in nonces are short-lived, so the window is
  small).
- `secretCandidates("api-key-pepper")` and
  `secretCandidates("connect-client-pepper")`: drop the `SESSION_SECRET`
  fallback the same way. API keys re-hash to the primary pepper on use,
  so keys minted under the dedicated pepper are unaffected; keys whose
  stored hash only matches the session-secret pepper (i.e. created
  before the pepper existed) must be re-hashed or re-issued first —
  enumerate them before deleting the fallback.
- `secretCandidates("credential-verify")`: drop `SESSION_SECRET` after
  2027-01-18 at the earliest — credentials minted pre-rebuild under
  `SESSION_SECRET` carry a 30-day TTL and the rebuild was 2026-12-19,
  so all are expired by then. Verify by checking that no live
  verification still succeeds only via that candidate (the JWKS
  publishes only signing keys, so external verifiers are unaffected).
- **Rollback per sub-step:** redeploy the previous deployment; the
  candidate lists are additive fallbacks, so re-adding them restores
  exactly the old acceptance set.

### Step 3 — OIDC state + guild-checkout tokens off the raw secret

- `lib/oidc.ts` (`stateSecret`) and `lib/stripe.ts`
  (`guildCheckoutKey`): derive from `SPIRALID_SESSION_ENCRYPTION_KEY`
  instead of `SESSION_SECRET`, keeping the existing HKDF info strings
  (`"guild-checkout-v1"`; add an info string for the OIDC state key —
  today it uses the **raw** secret, which is the weakest use in the
  codebase and should be HKDF-derived even if the root stays shared).
  No new env vars. TTLs are 10 minutes (OIDC state) and 2 hours (guild
  checkout), so a rotation strands at most an in-flight login/checkout,
  which the user retries — no lockout risk.
- **Rollback:** redeploy the previous deployment (in-flight states
  minted under the new key fail verification and the user retries).

### Step 4 — Delete the legacy session JWS branch — 2027-01-31

- Delete from `lib/session.ts`: the `jwtVerify` fallback in
  `parseSessionToken`, `SESSION_LEGACY_JWT_CUTOFF_MS` and
  `SESSION_LEGACY_JWT_REMOVAL_DATE`, and the `jwtVerify` import. Keep
  `extractSessionClaims` (shared by the JWE path).
- Precondition: the date has passed (no genuine legacy token can be
  valid — §1.1). No user impact: every live session is JWE by then,
  and any legacy token presented after the deploy is rejected exactly
  as a forged token is today.
- **Rollback:** redeploy the previous deployment. The only users
  affected by a rollback window are holders of legacy tokens, of which
  there can be none after the date — rollback is clean.
- Also update `SECURITY.md` and this plan to record the removal.

### Step 5 — Delete the legacy secrets — 2027-06-18

Two deletions, one deploy, both gated on preconditions:

- **a. `SPIRAL_ID_SECRET`:** delete the legacy candidate from
  `secretCandidates` (`lib/crypto.ts:143`), the
  `legacySecretsEnabled()` gate and `LEGACY_SECRET_REMOVAL_DATE`.
  Precondition: confirm in the production DB that no `enc:v1:`
  ciphertext and no credential still verifies only under the legacy
  key (decrypt/verify audit with the legacy candidate disabled —
  `SPIRALID_LEGACY_SECRETS=0` in a staging check first; the kill-switch
  already exists, so this can be rehearsed before the date by setting
  it to `0` in Preview and watching for failures).
- **b. `SPIRALID_API_KEY`:** delete `hasApiKey` (`lib/http.ts`) and the
  `SPIRALID_API_KEY` env var in Vercel. Precondition: the deprecation
  warning in the runtime logs has been silent for 30 days (no
  integrator still using it) **and** every known integrator has been
  told to move to `spiral_live_…` keys (dashboard Developers panel).
  If any integrator still uses it, notify first and slip the deletion
  — do not silently break an integration.
- **Rollback:** redeploy the previous deployment; re-add the env var in
  Vercel if it was deleted (values are not recoverable from Vercel
  after deletion — keep the decision, not the value, recorded).

### Step 6 — KMS (only at the §1.5 trigger)

- When the first enterprise customer, a regulatory requirement, or team
  growth beyond one operator arrives: move the KEK to a managed KMS
  (AWS KMS / GCP KMS / Azure Key Vault) per `SECURITY.md` §KMS/HSM —
  `lib/crypto.ts` only, DEK wrap/unwrap become KMS calls, ciphertext
  format `enc:v1:` → `enc:v2:` for KMS-wrapped DEKs, least-privilege IAM
  identity for the Vercel deployment, audit logging on every unwrap,
  automatic annual KEK rotation via DEK re-wrap. Same KMS can hold the
  credential-signing key.
- **Dev input required:** choice of provider + budget approval (KMS is
  paid; today the stack is US$0). Nothing to decide before the trigger.

## 4. Single missing piece

**Live Vercel env-var inventory (names only).** The Vercel MCP toolset
exposed to this agent has no read/list operation for environment
variables — only `create_project_env` / `edit_project_env` (writes,
forbidden by this task). Step 0 must be done from the Vercel dashboard
(or by an agent with a list-env permission). Everything else in this
plan was verified in code.

## 5. Decisions / input needed from Dev

1. **Step 1 deploy window** — the only step that touches every user's
   login. Approve the deploy + the live login/rotation check, and accept
   the noted rollback caveat (a late rollback after most sessions
   rotated would force re-login for the rotated minority).
2. **Step 5b timing** — if any integrator still uses `SPIRALID_API_KEY`
   near 2027-06-18, Dev decides: notify + slip, or break them on the
   date.
3. **Step 6 provider + budget** — only when the KMS trigger fires;
   nothing to decide now.
4. No decision needed for steps 2, 3, 4, 5a — they are mechanical
   deletions with dated preconditions already recorded in code.

## 6. What NOT to do

- Never rotate `SESSION_SECRET` in place before step 1c: there is no
  `_PREVIOUS` for it, so every session dies at once.
- Never set `SPIRALID_LEGACY_SECRETS=0` in production before the step-5a
  audit: pre-rebuild ciphertext/credentials that only decrypt/verify
  under `SPIRAL_ID_SECRET` would fail closed with no recovery.
- Never delete the `SPIRALID_API_KEY` env var before step 5b's
  preconditions: deletion is irreversible (Vercel does not return the
  value).
