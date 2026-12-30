# Spiral ID — Security

## Reporting a vulnerability

Report security issues privately. Do not open a public GitHub issue.

- Email: **legal@spiralid.com** (the contact published in
  `https://www.spiralid.com/.well-known/security.txt`)
- Policy: https://www.spiralid.com/trust
- Preferred languages: English, Portuguese

Include the affected URL or component, reproduction steps, and impact.
Please give us time to investigate before any public disclosure.

How the big platforms protect data, what Spiral ID adopts now, and what is
deliberately left for later. Written 2026-12-15 alongside a full audit.

## What the big techs use

- **In transit — TLS 1.3 everywhere** (Google, Meta, Microsoft,
  Stripe): authenticated encryption with forward secrecy on every
  connection, HSTS so browsers never fall back to plain HTTP.
- **At rest — AES-256 in an authenticated mode** (AES-256-GCM/XTS) for
  stored data, the baseline across Google Cloud, Azure and AWS
  platforms. Authenticated modes detect tampering, not just hide content.
- **Envelope encryption with KMS/HSM**: data is encrypted with a per-object
  data-encryption key (DEK); the DEK is wrapped by a key-encryption key
  (KEK) that lives in a Key Management Service / hardware security module
  (Google Cloud KMS, Azure Key Vault, AWS KMS). Rotation then re-wraps keys
  instead of re-encrypting data, and a leaked DEK exposes little.
- **End-to-end encryption** where the product is messaging: WhatsApp and
  Signal use the Signal Protocol (X3DH + Double Ratchet, AES-256 + HMAC),
  so the server only relays ciphertext.
- **Passwords** are never stored reversibly: Argon2id/bcrypt hashing where
  passwords exist at all, increasingly replaced by **passkeys/WebAuthn**
  (Google, Microsoft) — phishing-resistant public-key sign-in.
- **Zero trust + minimization**: verify every request, least-privilege
  access, collect the minimum data, and prefer designs where the server
  learns as little as possible — the same spirit as zero-knowledge proofs,
  which Spiral ID is built around.

## What Spiral ID adopts now

- **TLS + HSTS**: served by Vercel; HSTS (2 years, includeSubDomains,
  preload), CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy`, `frame-ancestors 'none'` / `X-Frame-Options: DENY`
  on every route (the embeddable badge is an image, unaffected by framing
  rules).
- **No passwords at all**: sign-in is a wallet signature over a one-time,
  10-minute nonce with domain and statement in the message. Each nonce
  request stands on its own (`v2_sign_in_nonces`, limits per wallet and
  network address, the latter kept only as a keyed hash). Nothing to
  hash, nothing to phish, seed phrases never requested, no transactions or
  token approvals — ever. Since 2026-12-18 there are also Google sign-in
  and passkeys/WebAuthn as login methods (see `AUTH-FUNCTIONAL.md`) —
  passkeys are phishing-resistant public-key sign-in, still no passwords.
  Social/passkey login proves access, never humanity, and never grants a
  seal by itself.
- **Envelope encryption at rest (AES-256-GCM)** for sensitive fields —
  today the sign-in nonce: a fresh random DEK per value, wrapped by a KEK
  derived with HKDF from `SPIRALID_ENCRYPTION_KEY` (preferred) or
  `SESSION_SECRET`, held only in environment variables, never in code or
  the database. Legacy plaintext rows still decrypt (pass-through), so the
  migration is additive and deletes nothing. See `lib/crypto.ts`.
- **Data minimization by design**: no documents, no biometrics, no name,
  email or phone to verify. The database (`v2_users`, `v2_passes`) holds a
  wallet address (public on-chain data), score, seal state, optional
  handle and visibility. Public surfaces (pass page, API, badge, OG image)
  expose only seal, score, masked wallet and member-since date; private
  passes return 404 on page, API and badge. The OG image for a private or
  nonexistent code is a generic image, identical in both cases, so it
  cannot be used as an existence oracle.
- **Score integrity**: computed only on the server; client-supplied scores
  are ignored (tested). Nonce consumption is atomic, replay is rejected
  (tested), signatures from another wallet are rejected (tested).
- **Sessions**: signed JWT in an http-only, Secure, SameSite=Lax cookie,
  30-day expiry with rotation every 7 days (changed 2026-12-17/18; was
  7 days — sessions issued before the change still expire in 7 days).
  Logout clears the cookie and revokes the token
  server-side: each token carries a `jti`, and logout stores its hash in
  the additive `v2_revoked_sessions` denylist, so a copied cookie stops
  working immediately (tested). Tokens issued before revocation existed
  have no `jti` and remain valid until expiry. Production refuses to run
  without a session secret — there is no weak fallback.
- **API hardening**: zod validation on every body, 16 KB payload cap
  (413 `PAYLOAD_TOO_LARGE` above it), per-IP and per-wallet rate limits
  on auth routes, CSRF check on state-changing POSTs (Origin header
  required and must match the host), generic 500s (no stack/SQL/secret
  leakage), parameterized SQL only. The public verify API sends
  `RateLimit-Limit/Remaining/Reset` headers and `Retry-After` on 429,
  and flags the demo pass with `"demo": true`.
- **Platform API keys**: communities/platforms create keys in the
  dashboard (Developers section). Keys use the `spiral_live_` prefix with
  256 bits of randomness, are shown exactly once at creation, and are
  stored only as peppered HMAC-SHA256 hashes (`SPIRALID_API_KEY_PEPPER`
  from env, falling back to the session secret) — never in plaintext,
  never logged. Verification compares hashes in constant time
  (`timingSafeEqual`). The public API accepts `Authorization: Bearer` or
  `x-api-key`: **600 requests/minute with a valid key** (per key and per
  IP), **60/minute without one**; an invalid or revoked key returns a
  clear **401**, and key-guessing attempts are bounded per IP.
  Revocation is immediate, at most 10 active keys per wallet, and usage
  is recorded minimally (counter + last-used timestamp) with real data
  only.
- **XSS**: React escaping everywhere, badge SVG XML-escaped, handles
  restricted to `[a-z0-9_]{3,24}` with reserved names blocked, no
  `dangerouslySetInnerHTML` in the codebase.
- **Secrets hygiene**: only in Vercel env vars; `.env` is gitignored and
  absent from the release tarball (only `.env.example` with names).

## What stays for later, and why

- **KMS/HSM for the KEK**: the right end state, but a managed KMS adds
  cost and operational surface we don't need yet. The envelope format
  already supports it: swapping the HKDF-derived KEK for a KMS-wrapped one
  touches `lib/crypto.ts` only. Trigger: first enterprise customer or
  regulatory requirement.
- **Dedicated `SPIRALID_ENCRYPTION_KEY` + rotation schedule**: today the
  KEK can derive from `SESSION_SECRET`; setting a dedicated 32-byte key in
  Vercel and rotating it (re-wrap DEKs) is a configuration task for Dev,
  documented here so it isn't forgotten.
- **E2EE**: there is no user-to-user messaging to encrypt end-to-end. If a
  messaging or private-data feature appears, Signal Protocol is the model.
- **Real zero-knowledge proofs**: LIVE since 2026-12-17 — Groth16 proofs
  of the Verified Human seal with a per-audience nullifier (see
  `ZK-DESIGN.md`); the score itself is still an on-chain activity signal
  computed on the server, not a ZK proof by itself, and the Trust page
  and Docs say so plainly. Remaining: a multi-party ceremony (the
  current setup is a single-operator local ceremony, stated honestly)
  and, as research, on-chain activity inside the circuit.
- **Passkeys/WebAuthn**: IMPLEMENTED and live since 2026-12-18
  (`lib/passkey.ts`, `AUTH-FUNCTIONAL.md`) — passkeys are a login
  method for wallet-free accounts (Google sign-in too); they prove
  access, never humanity. Remaining: the real-device browser ceremony
  test (fake-authenticator tests only so far).
- **Shared rate-limit store**: done in the 2026-12-15 security phase
  (Redis → Postgres → memory; see below).
- **Database TLS certificate verification**: DONE — strict mode
  (`rejectUnauthorized: true`) is the code default for every
  non-localhost database since the 2026-12-18 audit fix (P1-3);
  `SPIRALID_DB_TLS_VERIFY=1` is now redundant (kept accepted, ignored).
  The provider CA comes from `SPIRALID_DB_CA_CERT` when the provider's
  cert is not system-trusted — Neon's cert is publicly trusted, so no
  extra CA is needed there.
- **Dependency audit**: `bun audit` was blocked by the registry (403) and
  npm has no lockfile here; versions are current (Next 16.5.1, React
  19.3.1). Re-run audit in CI once the GitHub repo is synced.
- **Old-secret rotation**: secrets that existed in `.env` files of
  pre-rebuild deployments should be rotated (standing recommendation), and
  2FA should stay on for Vercel, Hostinger, X and GitHub accounts.

## Humanity score engine

The score is computed only on the server (`lib/score.ts`) from public
on-chain activity — transaction count (nonce) and native-balance presence —
read through public RPC fallbacks with short timeouts, no paid keys.
Total 0–100 points, exposed as 0–1 for API compatibility; the Verified
Human seal requires 50 points (0.5) **plus, since 2026-12-18 (bar A,
`lib/verification.ts`), a fresh human check (Turnstile, valid 30 days)
and a wallet whose first activity is 90+ days old** — legacy seals
verified before 2026-12-18 keep the seal while the score is fresh
(grandfathering; the human check is required at the next 90-day
revalidation). It is an activity signal, not a zero-knowledge proof by itself.

Per-network activity points use diminishing returns,
`cap * (1 - exp(-txCount / scale))`:

| Network | Cap | Scale | Notes |
| --- | ---: | ---: | --- |
| Ethereum | 55 | 15 | Mainnet history weighs most |
| Polygon PoS | 22 | 25 | |
| Base | 22 | 25 | |
| Arbitrum | 18 | 25 | |
| Optimism | 18 | 25 | |
| Polygon Amoy | 5 | 25 | Testnet: small weight by design |

Bonuses: multi-network breadth (mainnets with ≥3 transactions) adds
0/5/9/12/14 points for 1–5 active mainnets; native-balance presence adds
2 points per mainnet, capped at 6. The total is clamped to 100.

Why this shape: the previous engine counted only Polygon Amoy testnet
transactions (2 points each, seal at 25) — free to farm and blind to real
mainnet history. Now farming one cheap network saturates far below the
seal (1,000 Amoy transactions = 5 points; 500 Base transactions ≈ 24),
while real history reaches it (60 Ethereum transactions ≈ 56; modest
activity across Ethereum + Polygon + Base ≈ 55). A fresh wallet scores 0.

Resilience and integrity:

- Every network is read through several public RPC endpoints; a network
  that cannot be reached is reported as unavailable in the owner's
  dashboard breakdown instead of counting as zero activity.
- A partial read never lowers a stored score; a total outage keeps the
  stored score (recheck returns 503). Public surfaces keep the same
  response contract (score 0–1, `verifiedHuman` at 0.5).
- Results are cached per wallet for 60 seconds with in-flight
  deduplication, and auth/recheck/public-API rate limits still apply, so
  score checks cannot be used to hammer RPCs or enumerate at scale.
- Known limits, stated plainly: activity can be bought or farmed with
  enough time and gas, and a bought wallet carries its history. This
  engine raises the cost of fake humanity; stronger signals (social
  graph, real ZK proofs) remain future work.

Tests: `scripts/test-score.ts` (formula, farming caps, RPC-failure
injection, live fresh wallet vs. long-lived public address) and
`scripts/e2e-dashboard-check.ts` (dashboard flow; writes rows, so it runs
against a local server unless another host is allowed explicitly).

## Audit log

- 2026-12-15: full audit (auth/session, score/pass privacy, APIs, database,
  headers, XSS, wallet flow) + fixes: CSRF origin checks, payload cap,
  per-wallet rate limits, rate-limit bucket pruning, reserved handles
  (`trust`, `legal`, `support`, `security`), envelope encryption of nonces,
  wallet-picker + signature-format fallbacks in /verify. Negative tests in
  production: nonce replay, wrong signer, private pass 404 (page/API/
  badge), cross-origin POST, forged client score — all rejected. Mock
  wallet tests: `scripts/test-wallet-sign.ts`; e2e: `scripts/e2e-prod-check.ts`
  (local by default, see `scripts/write-target.ts`).

## Threat model and next phase

Security is the top priority for Spiral ID, above speed. Threats we design
against today, and where each is handled:

- **Bot/Sybil score farming** — multi-network caps with diminishing
  returns, testnet nearly worthless, breadth bonus; a bought/farmed wallet
  remains a known limit (see score engine above).
- **Pass enumeration** — short codes are 8 base62 characters from a CSPRNG
  (~2×10^14 combinations), private passes return 404 on every route shape
  (page, API, badge, OG), and the public API is rate-limited.
- **API key theft/leak** — keys are shown once, stored only as
  peppered HMAC-SHA256 hashes, compared in constant time, revocable
  immediately, capped at 10 active per wallet, with per-key and per-IP
  rate limits and a bound on key-guessing attempts.
- **Session theft/replay** — signed http-only Secure SameSite cookie,
  single-use short-lived nonces (encrypted at rest), CSRF origin checks on
  state-changing POSTs, no passwords anywhere.
- **Data leakage** — public surfaces expose only seal, score, masked
  wallet, short code/handle and member-since; the header session endpoint
  returns only the masked wallet; full addresses stay with the owner.
- **RPC outages/manipulation** — multiple public fallbacks per network,
  partial reads never lower a stored score, results cached briefly.

Next phase, in order: KMS/HSM for the key-encryption key (the dedicated
`SPIRALID_ENCRYPTION_KEY` / `SPIRALID_API_KEY_PEPPER` values are already
set, 2026-12-15 autonomy round); monitoring/alerts on auth failures, RPC
health and API-key abuse; then, once there are real users, an external
audit and a bug-bounty program. Already done since this list was written:
shared rate-limit store (Redis → Postgres → memory) and verified database
TLS by default. Known risks are recorded here rather than hidden:
activity-based scoring can be bought, and dependency audit needs CI once
the GitHub repo is synced.

## Audit log (continued)

- 2026-12-15: dashboard sidebar + multi-network score engine + short pass
  links (`/p/<code>`, legacy long links redirect, private stays 404) +
  platform API keys (hashed, one-time reveal, revocation, usage counters)
  + session-aware header. Extra security pass over auth/session, score
  anti-farm, short-code enumeration, API-key handling, CSRF, headers and
  public-surface leakage; key-guessing attempts bounded per IP. A redirect
  loop on `/@handle` found by e2e was fixed before final publication:
  only legacy long ids redirect, handles render.

## Security phase (2026-12-15, after the full audit)

Implemented and published in this phase:

- **CSP without 'unsafe-inline' for scripts**: per-request nonce via
  `proxy.ts`, `script-src 'self' 'nonce-…' 'strict-dynamic'`,
  `style-src 'self' 'nonce-…'`. Inline style *attributes* (React style
  props, cannot execute code) keep `style-src-attr 'unsafe-inline'`.
  The dashboard alone also gets `'wasm-unsafe-eval'`, because ZK proofs
  are computed there with WebAssembly. It lets scripts already allowed
  on that page compile WebAssembly; it does not allow JavaScript eval or
  any new script source.
  Nonce requires dynamic rendering, so the root layout is
  `force-dynamic`; verified locally and in production that every
  emitted script carries the header nonce. HSTS/nosniff/frame/referrer/
  permissions headers unchanged in `next.config.ts`.
- **Shared rate limiting**: limits now hold across serverless
  instances. Store order in `lib/rate-limit.ts`: Upstash Redis REST
  (already provisioned: `UPSTASH_REDIS_REST_*` / `KV_REST_API_*`) →
  Postgres (additive `v2_rate_limits`) → per-instance memory. A failing
  store is skipped for 60s. Bucket keys are SHA-256 hashed, so IPs and
  wallet addresses are not stored in plaintext in the limiter.
- **Rotation-safe secrets**: decryption tries KEK candidates
  (`SPIRALID_ENCRYPTION_KEY`, `…_PREVIOUS`, session secret) and API-key
  verification tries pepper candidates and re-hashes to the primary on
  use. The pepper no longer derives from the encryption key, so
  defining a dedicated encryption key cannot strand API keys or
  ciphertext. Runbook below.
- **PWA manifest** (`app/manifest.ts`, existing icons, black theme) and
  **RFC 9116 `/.well-known/security.txt`** (contact
  legal@spiralid.com, policy /trust).
- **Health/monitoring**: `/api/health` reports database, RPC and
  rate-limit store separately with latency and store kind, still
  `no-store`, no configuration values. Point an uptime monitor at it
  and alert on non-200; that external monitor is the remaining manual
  step (no account was created for this phase).
- **Database TLS verification support**: strict mode is now the DEFAULT
  in code (`lib/db.ts` `dbTlsConfig`): every non-localhost database
  connects with `rejectUnauthorized: true`, with the provider CA from
  `SPIRALID_DB_CA_CERT` (PEM) when the provider needs one — a missing
  CA fails closed rather than silently accepting any certificate.
  `SPIRALID_DB_TLS_VERIFY=0` opts out only outside production
  (localhost/dev). `SPIRALID_DB_TLS_VERIFY=1` is now redundant (kept
  accepted, ignored). Production must have the provider CA configured
  if the provider's cert is not system-trusted — otherwise the pool
  cannot connect at all. Changed 2026-12-18 (audit P1-3); no env var
  was changed by this fix.
- **Home JS weight**: the audit's ~604 KB counted a 112 KB legacy
  `noModule` polyfill chunk that modern browsers never download; real
  modern-browser JS is ~496 KB, dominated by React/Next runtime. The
  below-the-fold interactive demo is code-split. Further reduction
  would mean removing client interactivity (header session state, hero
  tilt, demo) — a product decision, not a safe mechanical cut.

### Dedicated key + rotation runbook (manual, values never in chat/code)

1. In Vercel → project `code-id` → Settings → Environment Variables,
   add `SPIRALID_ENCRYPTION_KEY` for Production+Preview with a fresh
   32-byte random value (e.g. generated by a password manager). Do not
   paste it into chat, code, or this repo.
2. Redeploy. New nonces encrypt under the dedicated key; old ciphertext
   still decrypts via the session-secret candidate. API keys unaffected.
3. Optionally add `SPIRALID_API_KEY_PEPPER` the same way; existing keys
   keep working and migrate to the new pepper on next use.
4. Rotation (every ~6 months or on suspicion): move current value to
   `…_PREVIOUS`, set a new primary, redeploy, wait one nonce TTL +
   session lifetime, then remove `…_PREVIOUS`. The record of who
   already used a ZK proof for an audience is keyed too
   (`lib/zk-registry.ts`) and has no end date: once a key leaves both
   variables, uses recorded under it are no longer recognised and each
   person could verify once more for those audiences. ZK commitments
   registered under it (30 days) also need registering again.
5. Rotate the pre-rebuild `.env` secrets too (standing recommendation);
   they predate this system and were never read by us.

### Real ZK — technical plan (not implemented, no site claim changed)

Goal: prove "score ≥ threshold" (and later "unique human") without
revealing the wallet or exact score to verifiers.

1. **Commitment first (small, honest step)**: server issues a signed
   credential (Ed25519) over {passId, scoreBand, expiry} at verify
   time; verifiers check the signature offline via a published JWKS.
   This is selective disclosure, *not* ZK — label it as such.
2. **Circuit**: prove in zero knowledge that a credential signed by
   Spiral ID exists with scoreBand ≥ threshold and a nullifier
   `H(credentialSecret, verifierId)` is correctly derived (prevents
   replay/double-claim per community without cross-community linking).
   Tooling candidates: Noir or Circom+snarkjs (Groth16, small proofs,
   browser proving) vs Halo2 (no trusted setup, heavier). Decide after
   a proving-time benchmark on a mid-range phone; target < 3s.
3. **On-chain activity inside the circuit** (trustless score) is the
   hard version: it needs Merkle proofs of account state per network
   (eth_getProof) verified in-circuit — research-grade, phase 3.
   Until then the server remains the score oracle and ZK only hides
   *which* wallet/score, which must be stated plainly.
4. **Rollout**: verifier SDK/API accepts `proof` alongside today's
   lookup; dashboard shows "private proof" sharing; external circuit
   audit before any "zero-knowledge" marketing claim.

### KMS/HSM — technical plan (not implemented)

1. Trigger: first enterprise customer, regulatory requirement, or
   team growth beyond one operator.
2. Move the KEK to a managed KMS (AWS KMS / GCP KMS / Azure Key Vault):
   `lib/crypto.ts` is the only file that changes — DEK wrap/unwrap
   becomes KMS Encrypt/Decrypt calls; ciphertext format already
   versioned (`enc:v1:` → add `enc:v2:` for KMS-wrapped DEKs).
3. Least-privilege IAM identity for the Vercel deployment, key policy
   denying export, CloudTrail/audit logging on every unwrap, automatic
   annual KEK rotation (re-wrap DEKs in a background job).
4. Same KMS can hold the credential-signing key for the ZK plan above.

## Autonomy round (2026-12-15, "resolve everything without anyone")

Done autonomously, no manual step left for the dedicated keys:

- **Dedicated secrets set on Vercel** (Production+Preview, type
  `sensitive`, generated with a CSPRNG and passed only inside the
  connector call — never printed, logged, or written to disk):
  `SPIRALID_ENCRYPTION_KEY`, `SPIRALID_API_KEY_PEPPER`, and
  `SPIRALID_CREDENTIAL_SIGNING_KEY`. Verified by listing names/targets
  only. A platform API key created *before* the pepper existed kept
  working after the change and migrated on use (tested in production,
  then revoked); pre-existing sessions stayed valid.
- **Legacy secret rotation**: `SPIRALID_API_KEY` (legacy rate-limit key
  from pre-rebuild deployments) and `SPIRAL_ID_SECRET` (fallback only;
  `SESSION_SECRET` is set in every environment and always wins) were
  rotated in place the same way and redeployed. Not rotated, with
  concrete blockers: wallet private keys (`ETHEREUM_PRIVATE_KEY`,
  `SPID_FAUCET_PRIVATE_KEY`, `SEPOLIA_PRIVATE_KEY`) — rotating means
  moving funds/contract roles, a product decision; database and Redis
  credentials — issued by their providers, need provider-side rotation;
  `SESSION_SECRET` — copying the old value into a `_PREVIOUS` slot would
  require reading the secret, which we refuse to do; `NEXTAUTH_SECRET` /
  `ENCRYPTION_SECRET` — unused by the current system, rotating them only
  risks breaking a rollback to pre-rebuild deployments.
- **Signed credential (ZK plan step 1, implemented)**: Ed25519-signed
  JWT (`lib/credential.ts`), issued from the dashboard Developers panel
  or `POST /api/pass/credential` for one named audience. Claims:
  `verifiedHuman`, coarse `scoreBand`, expiry (30 days), and a pairwise
  pseudonym stable per audience and unlinkable across audiences. No
  wallet, handle, pass id, or exact score. Verifiable offline via
  `/.well-known/jwks.json` (public keys only; previous key published
  during rotation). This is selective disclosure, **not** a
  zero-knowledge proof, and Docs/FAQ say so. Threat model, plainly:
  the server is still the score oracle; a credential can be shared by
  its owner until expiry; the pseudonym stops cross-community linking
  and enables one-account-per-person per community. Tests:
  `scripts/test-credential.ts` (9 checks) + production e2e (49/49).
- **Uptime monitoring without a new account**: scheduled check every
  30 minutes of `/api/health` and main routes, alerting the owner only
  on failure/recovery. First manual check: healthy (database, RPC,
  Redis rate-limit store up).
- **Test-row cleanup — not done, concrete blocker**: there is no
  database access from the operator environment without reading the
  `DATABASE_URL` secret, which we refuse to do, and no admin endpoint
  exists (adding one would widen the attack surface for housekeeping).
  Test wallets from e2e runs are private, handle-less, with revoked
  keys; expired rate-limit/session rows already self-prune. One public
  score-0 test pass from an interrupted intermediate e2e (2026-12-15)
  remains until database access exists; it holds no personal data.
- **Privacy/Terms** rewritten to match the real product (wallet as
  potentially personal data, score-by-address API nuance, retention,
  LGPD/GDPR rights, anti-Sybil acceptable use, honest score limits).
  Still not a substitute for professional legal review: controller
  identity/CNPJ, jurisdiction, retention periods, sub-processor list,
  and liability wording need a lawyer and owner decisions.

## Security round (2026-12-17) — rotation + real ZK

- **SESSION_SECRET rotated** (pre-rebuild value → fresh 48-byte random, Vercel Production+Preview+Development, old value never read). Old sessions invalidated; users sign in again. Nonces/API keys/credentials unaffected (dedicated keys already primary). `SPIRAL_ID_SECRET` legacy fallback NEUTRALIZED 2026-12-17: removed as a session secret in `lib/session.ts` — it can no longer mint or validate sessions even if the env var still exists; it remains only as a decrypt/verify candidate for pre-rebuild artifacts in `lib/crypto.ts`, `lib/api-keys.ts`, `lib/credential.ts`. Rotation via API was impossible (no reviewed MCP permission for env vars); to finish, delete the env var in the Vercel dashboard (Settings → Environment Variables → `SPIRAL_ID_SECRET` → delete), then redeploy. **Update 2026-12-19: done — `SPIRAL_ID_SECRET` was deleted from Vercel on 2026-12-17 and confirmed absent from the env-var list; later deployments already reflect the deletion.**
- **DB TLS verify already on**: `SPIRALID_DB_TLS_VERIFY=1` confirmed in production env vars.
- **Test-row cleanup — script ready, NOT run**: `scripts/cleanup-test-rows.sql`. No database access from here without reading the `DATABASE_URL` secret, and a fresh real user is indistinguishable from a test wallet (private, handle-less, score 0). The script deletes only expired rows and lists candidates for human confirmation.
- **Real ZK implemented**: see ZK-DESIGN.md. Groth16 circuit, local single-operator ceremony (documented caveat), commitment registry + nullifier anti-replay, browser proving, offline verification. Tests 11/11.
- **Legal review (internal, not professional)** and **audit/bug-bounty scope (prepared, not hired)**: see LEGAL-REVIEW-2026-12-17.md and SECURITY-AUDIT-SCOPE.md.

## Stage 1 + Stage 2 (2026-12-18 — credential/API security & bot firewall; PUBLISHED)

**Published to production 2026-12-18 ~15:34 -03** as steps 1–2 of the
8-step implementation order (`dpl_8TemARsrUr3thTZkztXZRqN8E4UM`).
Full test record:
`scripts/test-stage1-stage2.ts` (**30/30**).

**Stage 1 — credential & API security (gaps found by audit, fixed):**
- `POST /api/connect/token` had **no rate limit at all** — client-secret / auth-code / refresh-token guessing was unbounded. Now: 60/min per IP + 60/min per client_id, 16 KB body cap, OAuth-shaped 429 with `Retry-After`.
- Connect client secrets were hashed with **plain unsalted SHA-256** (`lib/connect-server.ts`). Now peppered HMAC-SHA256 (HKDF-derived key, `SPIRALID_CONNECT_CLIENT_PEPPER` / `_PREVIOUS` / `SESSION_SECRET` candidates, dev fallback outside prod); plain-SHA-256 hashes remain a verify-only legacy candidate and migrate to the peppered hash on use (new `updateClientSecretHash` store method, pg + memory). No production clients exist yet, so no live secret is affected.
- `POST /api/auth/recover` had only a per-identity limit (5/min) — bypassable by rotating the attacker-controlled `identityId`. Added a per-IP limit (20/min) alongside it.
- Rate limits added to every previously unlimited route (all generous, none break legitimate use): `/api/connect/{authorize 120, consent 60, userinfo 300, revoke 60, logout 60}`, `/api/auth/{session 120, me 120, linked 120 GET / 20 DELETE, passkey/list 120, logout 60, oidc/revoke-all 20}`, `/api/health` 60/min (each call runs DB + RPC + store checks), `/api/stripe/webhook` 300/min before signature verification (Stripe retries on 429), `/api/discord/status` 120/min, `GET /api/zk/commitment/:id` 120/min.
- New shared `rateLimited(info)` helper (`lib/http.ts`): 429s now carry `RateLimit-Limit/Remaining/Reset` + `Retry-After`.

**Stage 2 — firewall & bot protection (free / code-level only):**
- Abuse-strike system (`lib/abuse.ts`): repeated auth failures from one IP escalate 401 → 429 — 20 strikes/10 min for `api-key` and `connect-client`, 50/10 min for `stripe-webhook` and `discord-interaction`. Wired into: invalid API key (`/api/verify`), invalid client auth (`/api/connect/token`), invalid Stripe signature, invalid Discord signature. Strikes count on failure only, so an attacker cannot lock a victim out; legitimate callers (valid signatures/keys, a human mistyping a few times) never reach 20.
- Structured abuse logging (`logAbuse`): one JSON line per blocked attempt (`{event:"abuse", kind, ipHash, path, at}`) — IP hashed, no secret/token material — for the log monitor to alert on. Social-velocity fail-open already logged as `[abuse]`.
- Deliberately NOT done: Vercel WAF rules / Attack Challenge Mode are paid (Pro) — a Dev decision, not a code change; no global middleware shield was added because `proxy.ts` cannot use the shared rate-limit store on the edge and a per-instance memory guard would be weak and risky. Vercel's automatic DDoS mitigation stays the network-level backstop.

**Verified in this round:** `test-stage1-stage2` 30/30, `test-connect-e2e` 47/47, `test-connect` 53, `test-credential` 9/9, `test-stripe` 13/13, `test-discord` 32/32, `test-p1p2-fixes` 37/37, `test-wallet-sign` 8/8, `test-social` 76/76, `test-trust-engine` 67/67, `tsc --noEmit` clean on all changed files, `eslint` clean on all 22 changed/new files, `next build` exit 0. Pre-existing tsc noise untouched: 2 errors in `scripts/test-connect.ts:225` (literal-type comparison, file not touched here) and `TS6053` for deleted `scripts/bench-zk-tmp.ts`.

## P1/P2 fixes (2026-12-18 — audit 2026-12-18 §3 (P1-1..P1-7) + §4 (P2-1,2,4,5,6,7,8,9,12); PUBLISHED)

**Published to production 2026-12-18 ~06:44 -03** with the roadmap
package (`dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`). Local code changes for
the 2026-12-18 audit. Full
record: `ROADMAP-PROGRESS.md` ("P1/P2 fixes (local)").

- **P1-3 DB TLS:** verified TLS is now the code default (`lib/db.ts`
  `dbTlsConfig`); opt-out `SPIRALID_DB_TLS_VERIFY=0` works only
  outside production. Production needs the provider CA in
  `SPIRALID_DB_CA_CERT` if the cert is not system-trusted.
- **P1-4 Sessions:** rotation every 7 days (`rotateSessionIfDue`,
  wired into `GET /api/auth/session`), tokens minted after
  2026-12-18 without a `jti` are rejected (older ones grandfathered
  until expiry), `revokeAllSessions` watermark in
  `v2_session_revocations`. No "revoke all" UI yet — needs a
  dashboard button (Dev decision).
- **P1-5 Legacy secret:** `SPIRAL_ID_SECRET` is verify/decrypt-only
  everywhere, gated by `SPIRALID_LEGACY_SECRETS`, removal date
  2027-06-18. Credentials now FAIL CLOSED in production without a
  dedicated `SPIRALID_CREDENTIAL_SIGNING_KEY` (no `SESSION_SECRET`
  fallback for signing). **Verified in production 2026-12-18:
  `SPIRALID_CREDENTIAL_SIGNING_KEY` is set (Production + Preview)
  and `SPIRAL_ID_SECRET` is absent.**
- **P1-6 Stripe:** webhook returns 500 on fulfillment failure (Stripe
  retries; upsert is idempotent). Claim requires `guild_id` metadata
  match when the order already carries one, is rate-limited, and is
  logged. Without `guild_id` metadata, session_id + email remains
  the proof — set the metadata on the Payment Links (Dev/Stripe).
- **P1-7 Discord /verify:** wallet path now uses `getFreshPassScore`
  (recompute live when the stored score is > 7 days old); threshold
  unchanged.
- **P2-1** atomic Free-cap reservation (`reserveFreeGrantSlot`,
  per-guild advisory lock + `v2_free_grant_reservations`); **P2-2**
  unique index on `v2_zk_commitments.pass_hash` + atomic upsert;
  **P2-4** credential revocation by jti (`v2_revoked_credentials`);
  **P2-5** `SPIRALID_API_KEY` deprecated, removal 2027-06-18;
  **P2-6** CSP on `/api/*` via `next.config.ts`; **P2-7**
  `connect-src`/`img-src` restricted in `proxy.ts`; **P2-8** every
  completed social verification counts toward velocity, store
  failures are logged; **P2-9** 90-day pass revalidation flag
  (read-only, no auto-revocation); **P2-12** `/api/auth/session`
  returns only the masked wallet.
- **P1-1 (NOT changed in code):** live V1 score/seal untouched.
  Sybil cost + wallet-age gap documented in `TRUST-ENGINE.md`
  (§P1-1); wallet age is handed to the Trust Engine as the next
  signal, blocked on P1-2 (not fixed here).

## ZK verify fix (2026-12-17) — serverless worker hang

- **Bug found live after the first ZK deploy:** `POST /api/zk/verify`
  with a valid proof hung until Vercel's 300 s timeout (4 timeouts,
  deployment `dpl_HzjWEmcU5hg3zgMEL6psGrpqJyjt`); invalid proofs that
  failed the audience check answered fast, so the hang was strictly
  inside Groth16 verification. Cause: `snarkjs.groth16.verify`
  builds the bn128 curve multi-threaded, spawning `web-worker`
  Workers that never start inside a Vercel serverless function.
- **Fix:** `lib/zk.ts` now implements the same Groth16 check directly
  on ffjavascript with a single-threaded curve (no workers). Same
  math as snarkjs (multiExpAffine + pairingEq + strict point
  validity), cross-checked: snarkjs-generated proofs verify
  (`scripts/test-zk.ts` 11/11). Cold verify ~190 ms, warm ~50 ms
  locally. Gotcha fixed along the way: `fromObject()` needs BigInts,
  not JSON decimal strings — passing strings silently failed valid
  proofs.
- **Verified live on production** (`dpl_3Xwyqwab9r1wLLmwbVPQdyVo1uf4`):
  valid proof for an unregistered commitment →
  400 `COMMITMENT_NOT_REGISTERED` in 1.6 s (Groth16 passed); tampered
  proof → 400 `INVALID_PROOF` in 0.8 s; vkey/health/home/discord
  status all 200. The full register → prove → verify → replay flow
  still needs a signed-in wallet session (Dev's /verify flow) — the
  server-side verify path is proven; the commitment-registration
  path is only proven up to its 401-without-session and public
  lookup responses.
- **Deploy artifact fix (same round):** the 1.75 MB wasm and 510 KB
  zkey could not be uploaded through the Vercel deploy path (128 KB
  per CLI argument). They are now stored as 64 KB chunks in
  `public/zk/chunks/` and reassembled at build time by
  `scripts/assemble-zk.ts` (package.json `prebuild`, SHA-256 verified
  per chunk and per file); `scripts/split-zk-artifacts.py` regenerates
  the chunks. The deploy script excludes the assembled files.
