# Spiral ID — Roadmap Progress

Reference: `~/workspace/user/files/SpiralID_Roadmap_Melhorias.md`
Status: **local development only. Nothing in this file has been
published, deployed, or changed in production.**

## Fase 1 — Trust Engine V2 (done, local)

See `TRUST-ENGINE.md`. `lib/trust-engine.ts` (pure) splits the
legacy score into Reputation / Trust / Sybil Resistance, with the
social composite capped at 40 so a social pass never outranks a
verified wallet pass. Tests: `bun scripts/test-trust-engine.ts`
(19 tests). Legacy score, seals, API contract, and UI unchanged.

## Shield / Verify / Reputation / Developer API / Explorer + sitemap

Date: 2026-12-18 (local). Roadmap §4–§5. Everything below is local
only — no publish, no env/credential changes, no prod DB touched.

### Sitemap consistency (fixed in dev)

- **Problem:** `/giveaway` was listed in `app/sitemap.ts` while the
  page only exists locally (`app/giveaway/page.tsx`) and 404s in
  production — the sitemap advertised a route that does not serve.
- **Fix:** removed the `/giveaway` entry from `app/sitemap.ts` and
  left a comment in the file: the entry returns only when the page
  is published with Dev's approval. `app/giveaway/page.tsx` is
  **unchanged** (preserved, awaiting Dev's approval, per the roadmap
  rule). Not published.
- **`/pass` checked:** `app/pass/page.tsx` exists and serves the
  Spiral Pass explainer page (demo pass, how-it-works) — its sitemap
  entry stays.

### Spiral Shield — `lib/shield.ts` + `scripts/test-shield.ts`

Configurable eligibility rules engine, pure (no network, no DB, no
side effects). The caller supplies the applicant's already-computed
signals plus counters; the engine returns a decision.

- Inputs: legacy score (0–100), seal (`verified-human` /
  `community-verified` / `none`), method (`wallet` / `social`),
  evidence completeness, verification freshness; context: value
  tier (`low` / `medium` / `high`), guild id, grants this month,
  per-applicant and per-guild velocity counters.
- Rules (`shield-rules-v1`, defaults mirror live policy): min
  legacy score 50, required seal, allowed methods
  (`wallet-only` / `wallet-or-social`), monthly grant limit (Free:
  100, null = unlimited), per-applicant velocity cap, guild wave
  thresholds (10/hour, 50/day, from the social study), review
  margin (5 points above the bar).
- Tier floors the guild config cannot soften: high value always
  needs wallet + Verified Human seal; medium value + social is a
  review; social is a hard deny for high value (priced at ~US$ 1–11
  + lead time — never sound for money or irreversible outcomes).
- **No auto-block without a review path:** inconclusive =>
  `review`, never `deny` and never `allow` — near-threshold score,
  partial evidence, stale verification, guild velocity wave (which
  may be a legitimate giveaway rush). Only definite policy failures
  deny: below the bar, missing required seal, wrong method for the
  tier, hard monthly plan limit, one applicant hammering the
  endpoint. Every decision returns a human-readable reason and a
  structured audit entry (`shield.decision`, rules version,
  guild, tier, method, seal, score, timestamp) for an append-only
  log. A member already granted this month is never blocked by the
  monthly cap on re-verify.
- Not yet wired to the Discord bot or any route: integration fills
  the counters from `lib/plans.ts` (`monthlyVerifiedCount`) and the
  social velocity tables. That wiring is a pending item, not part
  of this change.
- Tests: `bun scripts/test-shield.ts` — **22 passed, 0 failed**.

### Spiral Verify / Reputation — `lib/reputation.ts` + `scripts/test-reputation.ts`

The Trust Engine dimensions as a portable reputation. Pure, no new DB.

- `reputationFromWallet` / `reputationFromSocial` /
  `reputationFromTrustEngine` build a versioned export
  (`reputation-v1`): method label, coarse score band only
  (`below-50` / `50-74` / `75-100` wallet, `social-0-40` social),
  legacy seal flags, the three dimensions, composite, labels,
  caveats, `issuedAt` / `expiresAt` (30 days default, same TTL as
  the signed credential).
- **Never uniqueness:** no field, label, or band asserts one person
  or one human. The validator rejects any import whose labels claim
  uniqueness, any social export claiming Verified Human, any social
  composite above 40, any social export with a wallet band, wrong
  schema versions, malformed JSON, invalid dates, and expired
  exports. The exact legacy score is never exported.
- `parseReputationExport` (accepts JSON string or value) /
  `exportReputation` / `isReputationExpired` are the import/export
  surface. Re-exports the Trust Engine types and builders so
  consumers import from one module.
- Tests: `bun scripts/test-reputation.ts` — **21 passed, 0 failed**.

### Developer API / SDK / Explorer

- **SDK skeleton — `sdk/`** (local, not published): `SpiralClient`
  (`verifyPass`, `verifyWallet`) for `GET /api/verify`, typed
  `SpiralApiError` with the real error codes (`NOT_FOUND`,
  `INVALID_API_KEY`, `RATE_LIMITED`, `VALIDATION_ERROR`,
  `NETWORK_ERROR`, `INVALID_RESPONSE`, …), `verifyCredentialOffline`
  (Ed25519 JWT via the public JWKS — no API call, no tracking).
  Keys come from the environment, are sent only as a Bearer header,
  and are never logged or hard-coded. Examples in `sdk/examples/`
  use the public `demo` pass and read any credential from the
  environment. README + package.json (`@spiral-id/sdk` 0.1.0,
  private). Tests: `bun scripts/test-sdk.ts` — **15 passed,
  0 failed** (stubbed fetch; includes a locally generated Ed25519
  keypair + stub JWKS, wrong-audience and tampered-token rejection).
- **`DEVELOPER-API.md`** (repo root): live verify API reference,
  the `verifiedHuman`-not-score rule, auth + rate limits (60/min
  public, 600/min with key), error-code table, SDK quickstart,
  offline credential verification, and the **signed webhooks
  design** (HMAC-SHA256 over `timestamp.body`, `Spiral-Signature` /
  `Spiral-Timestamp` / `Spiral-Idempotency-Key` / `Spiral-Event`
  headers, 5-minute replay window, idempotency dedup ≥ 24h,
  exponential-backoff retries up to 5 attempts over ~24h, secret
  rotation). Webhooks are **design only** — no endpoint, event, or
  secret exists yet.
- **Explorer — `app/explorer/page.tsx`** (local, not in the sitemap
  yet): read-only demo page reusing the existing design
  (`wrap page signature-page`, hero, cards, `PassCard`). Lookup goes
  through the existing public `GET /api/verify/:id`, so the privacy
  rule is the API's own — public passes render, private passes
  answer 404 (shown as "not found", never "private"). Aggregate
  stats only via `lib/explorer.ts` (three `COUNT(*)` queries:
  public passes, Verified Human public passes, Community Verified
  public passes; null — "unavailable", never invented — without a
  database). No profiles listed, no per-user rows. Small CSS added
  to `app/globals.css` (lookup row + stat grid, mobile-stacked).

### Crypto-free access design

Status: **design section only. No new providers built, no OAuth
apps configured, no prod config changed.**

What exists today: the social path (`lib/social.ts`) already
verifies without a wallet — Discord account age (snowflake),
guild membership age, counted roles, boosting — capped at 40
points, Community Verified seal at 28, never Verified Human,
opt-in per guild, 30-day re-verification. It is the only
crypto-free verification in production, and it is Discord-only.

What a crypto-free **web login** ("Continue with Spiral ID" without
a wallet) would need, in order:

1. **Discord OAuth** — the shortest path: the social identity
   already exists server-side. Needs a real Discord OAuth app
   (client id/secret, registered redirect URI), a server-side code
   exchange, and a web session for social users (today they have
   none — the single-use link code is the only auth, and the role
   in Discord is the product). Session shape, CSRF/state, and
   revocation would follow the existing wallet-session code.
2. **X OAuth** — needs a real X OAuth app + server-side token
   exchange. Today the X provider is explicitly unconfigured
   (`SOCIAL_PROVIDERS` in `lib/social.ts`): a typed @handle proves
   nothing and is never accepted. Signals would be account age and
   account standing read server-side, with the same caps and floors
   discipline as Discord — not a follower count.
3. **Telegram Login Widget** — needs the bot token hash check on
   the server (Telegram's `auth_date` + HMAC verification).
   Same treatment: identity proof only, capped, never Verified
   Human.
4. **Passkeys / WebAuthn** — a later step, after the OAuth
   sessions exist: a passkey binds a device to the social identity
   so the user can return without re-doing OAuth every time. Needs
   a credential store, attestation policy, and recovery story
   before it is real — passkeys without recovery lock people out.

Blockers (why none of this is built yet):

- **No OAuth apps configured** — no Discord/X/Telegram OAuth
  client exists for web login; creating one needs Dev (owner
  credentials, redirect URIs for spiralid.com + localhost).
- **No prod config** — no client secrets, no redirect URIs, no
  session design for social web users; adding them is a prod
  change that needs Dev's explicit approval.
- **Abuse review first** — each new provider re-opens the social
  pricing question (how cheap is a sealed account on that
  provider, and what value tier may it touch?). The Discord study
  (aged account ~US$ 0.69–11) is the template; X/Telegram need
  their own before any seal is offered.
- **Scope discipline** — a crypto-free login must not become a
  second, weaker Verified Human. The seal split (wallet = Verified
  Human, social = Community Verified, capped, low-value only)
  stays; a web login changes *access*, not *trust*.
- **Not the same as Spiral Connect's buttons** — Dev defined
  Connect's login surface as exactly three buttons (Continue with
  Google, Continue with Apple, Continue with Spiral ID), where
  Google/Apple are options the *integrator* offers, not Spiral ID
  providers. The Discord/X/Telegram OAuth above is about verifying
  a social identity for the social path, not about that button
  surface; the two tracks meet only at the session layer.

## Tests run (2026-12-18, local)

| Suite | Command | Result |
| --- | --- | --- |
| Shield | `bun scripts/test-shield.ts` | 22 passed, 0 failed |
| Reputation | `bun scripts/test-reputation.ts` | 21 passed, 0 failed |
| SDK | `bun scripts/test-sdk.ts` | 15 passed, 0 failed |
| Trust Engine (regression) | `bun scripts/test-trust-engine.ts` | 67 passed, 0 failed |
| Score (regression) | `bun scripts/test-score.ts` | 10 score checks passed |
| Social (regression) | `bun scripts/test-social.ts` | 76 passed, 0 failed (DB integration skipped — gated, needs `RUN_SOCIAL_DB_TESTS=1` + a database) |
| Typecheck | `bun run typecheck` | clean, 0 errors (fresh `tsconfig.tsbuildinfo`) |
| Lint (changed files) | `eslint lib/shield.ts lib/reputation.ts lib/explorer.ts sdk/ scripts/test-*.ts app/sitemap.ts app/explorer/` | clean, 0 findings |
| Dev render | `next dev` on port 3101 | `/explorer` 200 (hero + lookup form render); `/sitemap.xml` 200, 0× `giveaway`, `/pass` present, `/explorer` not listed (intended); `GET /api/verify/demo` 200 with the demo pass; unknown id 404 |

Notes from verification: the first Explorer draft imported
`PassCard` (async server component) and then `@/lib/pass` from the
client lookup component — both broke the dev build (server
components / the `pg` driver cannot ship to the browser). Fixed by
rendering the result with plain markup in the client component and
taking `passUrl` from the API response; `lib/pass` is no longer
imported client-side. A clean full `typecheck` passes; one
interleaved run briefly showed a stale error in
`scripts/test-p1p2-fixes.ts` (a file this work did not touch) from
a sibling worker's background typecheck — the clean re-run with a
fresh buildinfo is 0 errors.

## Pending items

- Shield wiring: connect `evaluateShield` to the Discord bot
  (`/verify` flow) and/or a guarded-action route, filling counters
  from `lib/plans.ts` and the social velocity tables; persist the
  audit entry to an append-only log (no table exists yet).
- Reputation issuing: no dashboard/API endpoint mints or serves
  reputation exports yet — `lib/reputation.ts` is the pure
  builder/validator only.
- SDK publish: `sdk/` is a local skeleton (`private: true`); no
  npm publish, no versioning/release process decided.
- Webhooks: design only — no endpoint, event emission, secret
  provisioning, or receiver documentation beyond `DEVELOPER-API.md`
  §4.
- Explorer: not in the sitemap; add only with Dev's approval of
  the page (same rule as `/giveaway`).
- Crypto-free web login: blocked on OAuth apps + prod config +
  per-provider abuse review (see design above) — needs Dev.
- `/giveaway` page: still local only, still awaiting Dev's approval
  to publish (sitemap now honestly omits it).

## Spiral Pass + Spiral Connect (local)

Date: 2026-12-18. Roadmap §2–3. Local/dev only — no prod publish/deploy,
no env/credential changes, no prod DB, no visual redesign, existing
design system reused (black `#000000`, lime `#bef264`, existing
components/classes). The live pass page visuals are unchanged.

Note: this is the **provider** side of login ("Continue with Spiral ID"
in third-party apps), complementing the crypto-free *consumer* login
design above (Discord/X/Telegram OAuth for signing in *to* Spiral ID
without a wallet). Different direction, no overlap.

### What was built

**Spiral Pass (§2)**
- `lib/pass-qr.ts` (new, pure): minimal verifiable-QR payload — the
  canonical public pass URL only, no wallet, no exact score, no private
  data. Strict `parseQrPayload()` validation; QR image via the existing
  `qrcode` dep, same rendering options as `PassCard`.
- `components/PassQrCode.tsx` (new): reusable QR block in the existing
  `.pass-qr-wrap` / `.pass-qr` styles. Not wired into `PassCard` (which
  already renders its own QR from the same URL) — no visual change.
- `lib/pass.ts` (additive): `TrustLevel` + `trustLevelForPass()` —
  Unverified / Community Verified / Verified Human / Advanced,
  documented as meaning (not reputation); Advanced requires a ZK proof
  on record and is currently unreachable (no seal granted by levels
  alone). `zkVerified?` field on `SpiralPass`.
- Expiry/revocation: **reused the P1 team's P2-4 implementation**
  (found already in the tree during this step): `v2_revoked_credentials`
  table in `lib/db.ts`, `revokeCredential()` / `isCredentialRevoked()`,
  revocation checked inside `verifyCredential()`. Credential TTL stays
  30 days, Ed25519/JWKS. My duplicate implementation was removed.
- Revalidation 90d: **reused the P1 team's P2-9 implementation**
  (`PASS_REVALIDATION_DAYS`, `passNeedsRevalidation()`,
  `needsRevalidation` flag on `SpiralPass`). Stale is a nudge to
  Recheck, never an automatic revocation; unknown last-update counts
  as needing revalidation (fail-closed).
- Docs: `PASS-EVOLUTION.md` (QR, expiry/revocation, revalidation,
  trust levels, compatibility, pending).

**Spiral Connect (§3, dev/test only)**
- `lib/connect.ts` (new, pure + in-memory store): PKCE S256 helpers
  (RFC 7636 vector), state/nonce generation + constant-time match,
  redirect allowlist (exact match, localhost + spiralid.com subdomains
  only), granular scopes (`openid`, `profile-minimal`,
  `verified_human`, `score_band` — never wallet/exact score), pairwise
  pseudonym per client (reuses `pairwisePseudonym` from
  `lib/credential.ts`), authorization-code store (in-memory, TTL
  10 min, single-use, PKCE + redirect binding, revocation list),
  token-exchange **stub** (redeems the code, issues no token).
- `app/connect/demo/page.tsx` + `components/ConnectDemo.tsx` (new):
  demo page reusing existing page styles, **exactly three buttons** —
  "Continue with Google", "Continue with Apple" (integrator options,
  placeholders explaining the integrator configures its own providers;
  no Google/Apple provider built, no API called) and "Continue with
  Spiral ID" (local PKCE demo flow in the browser, no request sent).
  Page is `noindex`.
- Passkeys/WebAuthn: design doc + stub types only
  (`PasskeyCredentialStub`, `PasskeyRegistrationOptionsStub`,
  `passkeyStatus()` → pending-decision). No provider, no browser
  credential creation.
- Docs: `SPIRAL-CONNECT.md` (protocol, helpers, demo, passkeys, pending).

### Files changed/added (this section)

- Added: `lib/pass-qr.ts`, `lib/connect.ts`, `components/PassQrCode.tsx`,
  `components/ConnectDemo.tsx`, `app/connect/demo/page.tsx`,
  `scripts/test-pass-qr.ts`, `scripts/test-connect.ts`,
  `PASS-EVOLUTION.md`, `SPIRAL-CONNECT.md`.
- Edited (additive only): `lib/pass.ts` (trust levels, `zkVerified?`),
  `lib/credential.ts` (exported `pairwisePseudonym` only — revocation
  and key-separation work found in-tree is the P1 team's).
- `lib/db.ts`: no net change (a duplicate `v2_revoked_credentials`
  DDL line added during this step was removed; the P1 P2-4 table stays).
- Not touched: `components/PassCard.tsx`, `app/pass/`, `app/verify/`,
  any env vars, credentials, prod DB, or deployment config.

### Tests executed (local, 2026-12-18) — real results

- `bun scripts/test-pass-qr.ts` — **32/32 passed** (QR minimality,
  trust levels, revalidation 90d, revocation no-DB behaviour).
- `bun scripts/test-connect.ts` — **48/48 passed** (RFC 7636 PKCE
  vector, state/nonce, redirect allowlist incl. lookalike/userinfo
  rejection, scopes, pairwise pseudonym, code single-use/expiry/
  PKCE-mismatch/redirect-mismatch/revocation, exchange stub).
- `bun scripts/test-credential.ts` — **9/9 passed** (regression; run
  after the dedup against the P1 implementation).
- `bun run typecheck` (`tsc --noEmit`) — **clean**.
- `npx eslint` on all new/edited files — **clean** (0 errors, 0 warnings).
- `next build` (local, `bun run build`) — **passed, exit 0**
  (`/connect/demo` in the route list, compiled + static generation +
  typecheck all green). Note: an earlier build attempt in the same
  session failed typecheck on two P1-team files
  (`app/explorer/ExplorerLookup.tsx`, `scripts/test-p1p2-fixes.ts`);
  the P1 team fixed those before this rerun — the failure was never
  in this section's files. A first foreground attempt was killed at
  ~43 s (exit 143, sandbox exec limit, no error output); the rerun
  completed in the background.

### Concurrency note (important for the next step)

While this step ran, the P1 team was editing the same tree in parallel:
credential revocation (P2-4), pass revalidation (P2-9), key separation
(P1-5), the `v2_revoked_credentials` DDL, and the §4–§5 work above
already existed in-tree. My first versions of the revocation and
revalidation pieces duplicated theirs and were removed; the P1
implementations are the canonical ones and my tests were rewritten
against them. If the tree looks different from this log, re-check
`lib/credential.ts`, `lib/pass.ts` and `lib/db.ts` first.

### Pending (this section; needs Dev / external providers / prod config)

- Google/Apple providers: **not built, by design** — integrators
  configure their own Google/Apple OAuth clients; Spiral ID calls
  neither API.
- Production token endpoint, client registry, developer panel,
  DB-backed code store + authorization revocation table, consent UI.
- Passkeys/WebAuthn: browser/platform support decision, then a
  WebAuthn ceremony design (RP ID, recovery, relation to wallet session).
- ZK-on-record signal that would make the Advanced trust level
  attainable; any decision on automatic seal expiry (product decision).
- Full test suites (Discord/ZK/Stripe) before any deploy.
- Nothing in this step is published or deployed.

## P1/P2 fixes (local) — audit 2026-12-18 §3 (P1-1..P1-7) + §4 (P2-1,2,4,5,6,7,8,9,12)

Local only, additive / backwards-compatible. V1 live behaviour unchanged except where the fix is a strict hardening covered by tests (noted per item). Nothing published, no env var changed, no prod DB touched.

### What changed

- **P1-3 DB TLS (`lib/db.ts`, `dbTlsConfig`)** — verified TLS is now the code default for every non-localhost database (`rejectUnauthorized: true`, provider CA from `SPIRALID_DB_CA_CERT` when needed; missing CA fails closed). `SPIRALID_DB_TLS_VERIFY=0` opts out only outside production. Localhost still uses no TLS. No env var changed.
- **P1-4 Session rotation (`lib/session.ts`)** — rotation every 7 days (`SESSION_ROTATION_INTERVAL_SECONDS`, `rotateSessionIfDue`, wired into `GET /api/auth/session` — the dashboard call). Tokens minted at/after 2026-12-18 without a `jti` are rejected; older ones are grandfathered until expiry (all expire by 2027-01-17). `revokeAllSessions(address)` watermark in new additive table `v2_session_revocations` (checked in `getSession` via `iat`). No "revoke all" UI yet — needs a dashboard button (Dev decision).
- **P1-5 Legacy secret (`lib/credential.ts`, `lib/crypto.ts`, `lib/api-keys.ts`)** — `SPIRAL_ID_SECRET` is now verify/decrypt-only everywhere, gated by `SPIRALID_LEGACY_SECRETS` (set `=0` to disable now), removal date **2027-06-18** (`LEGACY_SECRET_REMOVAL_DATE`, exported from `lib/crypto.ts`). Credential signing FAILS CLOSED in production without a dedicated `SPIRALID_CREDENTIAL_SIGNING_KEY` — no `SESSION_SECRET` fallback for signing new credentials. JWKS publishes only signing keys. Verification still accepts pre-rebuild `SESSION_SECRET`/`SPIRAL_ID_SECRET` signatures until they expire.
- **P1-6 Stripe (`app/api/stripe/webhook/route.ts`, `app/api/stripe/claim/route.ts`)** — webhook returns **500 `FULFILLMENT_FAILED`** on fulfillment failure so Stripe retries (upsert is idempotent); unknown event types still 200. Claim now requires the `guild_id` metadata match when the order already carries one (`409 GUILD_MISMATCH`), is rate-limited (10/min/IP, 5/min/session), and logs attempts (session-id prefix only). Without `guild_id` metadata, session_id + email remains the proof — setting the metadata on the Payment Links is a follow-up for Dev/Stripe.
- **P1-7 Discord /verify (`lib/discord.ts`, `app/api/discord/interactions/route.ts`)** — new `getFreshPassScore` / `isScoreStale`: a stored score older than 7 days (`SCORE_FRESHNESS_DAYS`) is recomputed live via `humanityScore` (60 s cache) before granting; partial reads never lower the stored score; total RPC outage falls back to the stored score with `fresh: false`. Seal threshold unchanged (50). Wired into the wallet path of `/verify` only; `/check` still shows the stored score.
- **P1-1 (docs only, no live score change)** — V1 score/seal untouched. Sybil cost (selo por poucos dólares em taxas L2) + wallet-age gap documented in `TRUST-ENGINE.md` (§P1-1); wallet age (first tx / first active block + time-distributed activity) handed to the Trust Engine team as the next signal, blocked on P1-2 (not fixed here).
- **P2-1 Free cap (`lib/plans.ts`, `lib/db.ts`)** — `reserveFreeGrantSlot`: check + insert in one transaction under a per-guild advisory lock, counting grants AND earlier reservations; re-verifies free; unlimited plans bypass. Wired into `/verify` (wallet + social) and the link route before `grantRole`. New additive table `v2_free_grant_reservations`.
- **P2-2 ZK commitment (`lib/db.ts`, `app/api/zk/commitment/route.ts`)** — `CREATE UNIQUE INDEX IF NOT EXISTS v2_zk_commitments_pass_hash_key` + atomic `INSERT … ON CONFLICT (pass_hash) DO UPDATE` (replaces DELETE-then-INSERT).
- **P2-4 Credential revocation (`lib/credential.ts`, `lib/db.ts`)** — new additive table `v2_revoked_credentials`; `revokeCredential(jti)` / `isCredentialRevoked(jti)`; `verifyCredential` checks revocation before signature verification. No revocation endpoint/UI yet.
- **P2-5 Legacy API key (`lib/http.ts`)** — `hasApiKey` still works but logs one deprecation warning per process; removal date **2027-06-18** (`LEGACY_API_KEY_REMOVAL_DATE`). Documented in `SECURITY.md`.
- **P2-6/7 CSP (`next.config.ts`, `proxy.ts`)** — restrictive CSP on `/api/*` via `next.config.ts` (`default-src 'none'; frame-ancestors 'none'; …`). Page CSP restricted: `connect-src 'self' https://*.spiralid.com wss://*.spiralid.com` (RPC/Discord/Stripe are server-side only), `img-src 'self' data: blob:` (all page images/API calls verified same-origin or `*.spiralid.com`; docs badge image is `www.spiralid.com` = `'self'`).
- **P2-8 Social velocity (`lib/abuse.ts`, `app/api/discord/link/route.ts`)** — every completed social verification now counts toward IP/fingerprint day caps + guild wave buckets (was: only the first link). Store failures are logged (`[abuse] … fail-open`) instead of silent.
- **P2-9 Pass revalidation (`lib/pass.ts`, `app/api/auth/session/route.ts`)** — `PASS_REVALIDATION_DAYS = 90`, pure `passNeedsRevalidation`, read-only `needsRevalidation` flag on the pass object + session response (a just-completed live read counts as fresh). No DB migration, no automatic seal revocation (product decision for Dev).
- **P2-12 Session address masking (`app/api/auth/session/route.ts`, `components/DashboardClient.tsx`)** — the endpoint now returns only `maskedWallet` (never the full address); the dashboard already only displayed a masked chip, so it now consumes `maskedWallet` directly.
- **Docs (`SECURITY.md`, `TRUST-ENGINE.md`)** — TLS default, legacy-secret grace/removal, and the full P1/P2 list recorded; P1-1 Sybil-cost note in `TRUST-ENGINE.md`.
- **Incidental pre-existing fix (`app/explorer/ExplorerLookup.tsx`)** — `tsc` failed on `pass.socialSealed` not existing on `PublicPassResult` (the API returns `communityVerified`, the component read `socialSealed`, so social passes always showed "In Progress"). Added the optional field and mapped it from `communityVerified`.

### Files changed/added (this section)

`lib/db.ts`, `lib/session.ts`, `lib/credential.ts`, `lib/crypto.ts`, `lib/api-keys.ts`, `lib/discord.ts`, `lib/plans.ts`, `lib/pass.ts`, `lib/http.ts`, `lib/abuse.ts`, `proxy.ts`, `next.config.ts`, `app/api/stripe/webhook/route.ts`, `app/api/stripe/claim/route.ts`, `app/api/discord/interactions/route.ts`, `app/api/discord/link/route.ts`, `app/api/zk/commitment/route.ts`, `app/api/auth/session/route.ts`, `components/DashboardClient.tsx`, `app/explorer/ExplorerLookup.tsx`, `SECURITY.md`, `TRUST-ENGINE.md`, `scripts/test-p1p2-fixes.ts` (new), `ROADMAP-PROGRESS.md` (this section).

### Tests run (2026-12-18, local) — real results

- `bun scripts/test-p1p2-fixes.ts` — **37/37 passed** (DB TLS defaults incl. prod opt-out ignored, rotation/jti pure helpers, score staleness, 90-day revalidation, free-cap month key, credential dedicated-signing + legacy verify-only + grace-off rejection, crypto legacy decrypt + grace-off, legacy API key still working, webhook 500 on fulfillment failure + 200 on unknown event, prod fail-closed in a child process).
- `./node_modules/.bin/tsc --noEmit` — **clean** for all project code (only remaining output is 2 pre-existing `TS6053` lines about missing generated `.next/dev/types/*` files — an environment/stale-`.next` issue, not code; the same run was clean of code errors).
- `./node_modules/.bin/eslint` on all 22 changed/new files — **clean** (0 errors, 0 warnings).
- Regression suites, all passing: `test-credential` **9/9**, `test-stripe` **13/13**, `test-discord` **32/32**, `test-wallet-sign` **8/8**, `test-social` **76/76**, `test-score` **10/10** (incl. live RPC checks), `test-zk` **11/11**. `test-trust-engine` (P1-2) NOT run — out of scope for this section.
- `next build` — **not run** in this step (run before any deploy).

### NOT done and why (needs prod / Vercel / Dev)

- **P1-2 Trust Engine v1** — not fixed here (separate workstream; see "Fase 1 — Trust Engine V2" above).
- **P1-5 verification in Vercel** — could not confirm `SPIRAL_ID_SECRET` is deleted from prod env vars, nor that a dedicated `SPIRALID_CREDENTIAL_SIGNING_KEY` is actually set in production. The code now fails closed without it, so a deploy without the dedicated key would break credential issuance — Dev must confirm both before deploying.
- **P1-3 prod CA** — if the prod Postgres cert is not system-trusted, `SPIRALID_DB_CA_CERT` must be set in Vercel or the pool will fail closed (no connection). Not verifiable from here.
- **P1-6 claim proof** — `guild_id` metadata on the Payment Links is not set (Stripe dashboard, Dev). Until then, session_id + email remains the claim proof.
- **P1-6 webhook alerting** — failure is logged + 500 (Stripe retries and shows the failed delivery); no separate alert channel was added.
- **P1-4 / P2-4 / P2-9 UI + endpoints** — no "sign out everywhere" dashboard button, no credential-revocation endpoint, no automatic seal expiry (all product decisions for Dev).
- **P2-1/P2-2/P2-4 DB behaviour under concurrency** — SQL/transaction design implemented and reviewed, but NOT proven against a live Postgres (no prod DB access, no local Postgres here); the new DDL only takes effect when `ensureSchema` runs against a real database.
- **P1-7 link-route grant path** — the web link flow (`/api/discord/link`) still grants on the stored pass score; only the Discord `/verify` path got the fresh-score check. Wiring the same helper into the link flow is the follow-up.
- **First real Stripe purchase** — the webhook-500/claim path is proven only with a mocked no-DB failure, not with a real US$ 9 payment.
- Nothing in this section is published or deployed.

## Reconciliation (coordinator, 2026-12-18 ~01:00 -03)

- The 4 workstreams edited the same tree in parallel. Mid-task `tsc` showed 16 errors (duplicate revocation section in `lib/credential.ts`, plus `scripts/test-pass-qr.ts` / `sdk/credentials.ts`); the Pass/Connect team removed its duplicate implementations in favour of the P1 team's canonical revocation/revalidation code, and the P1 team fixed the Explorer type error. One sibling shell was SIGTERMed by another worker's cleanup (`kill 4960`) — its lint run was re-executed clean afterwards.
- Final coordinator verification (after all 4 completed): `tsc --noEmit` clean, `next build` passed (routes include `/connect/demo`, `/explorer`, `/giveaway` locally), eslint clean on all changed files, full regression below — 401 checks, 0 failures.
- Deploy blocker (unchanged): code now fails closed without a dedicated `SPIRALID_CREDENTIAL_SIGNING_KEY` in production and requires verified DB TLS (CA cert if the provider cert is not system-trusted). Dev must confirm both in Vercel before ANY deploy of this tree.

## Production publish + V2 parallel validation (2026-12-18 ~06:40 -03)

### Step 1 — published to production
- Preview `dpl_A1HKg5osqpRDnVujmj5zoPdR4W6g` was READY but had no promote tool in the Vercel connector, so the exact same tree was redeployed as production via `scripts/deploy-vercel.py production`.
- **Production deployment: `dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`**, target production, state READY, aliases include spiralid.com, www, app/docs/support/status/api.spiralid.com. Rollback point preserved (not deleted): `dpl_Asmc3YK3EbQ1UdhADDefd2d348Un`.
- No env/credential changes, no destructive migration, no new services. Neon DB untouched.
- Production verification (curl, 2026-12-18 ~06:42 -03): `/api/health` 200 healthy (database up, rpc up, rateLimit up); `/`, `/verify`, `/discord`, `/giveaway`, `/trust`, `/pricing`, `/connect/demo`, `/explorer`, `/api/verify/demo` (demo 0.92, verifiedHuman), `/.well-known/jwks.json` (1 Ed25519 key), `/.well-known/zk-vkey.json` — all 200. Subdomains scoped: app/docs/support/status/api 200 on their routes; docs/pricing, app/docs, api/ root all 308 to www as designed. `/sitemap.xml` 200, `/giveaway` NOT listed (intentional, pending Dev).
- **No rollback needed** — no regression observed.

### Step 2 — Trust Engine V2 parallel validation (NOT activated)
- New script `scripts/validate-trust-v2.ts`: **18 passed, 0 failed** (run twice, same result). Real public addresses only (long-lived public address, fresh throwaway, 0x000...1) + synthetic cases. Acceptance criteria A1–A8 all pass — see `TRUST-ENGINE.md` "Validação V2 em dados reais".
- Key numbers: cheap V1 seal (0.548) → V2 sybil 58.6 `low-sybil-cost`; long-lived real wallet → legacy 1.0, V2 composite 78.3 (88.8 with veteran age 730d, legacy unchanged); fresh wallet → composite 0; social sealed → composite capped 40, never Verified Human.
- **Decision: V2 stays parallel/inactive.** Validation passed, but the sample (3 real addresses) is too small to calibrate FP/FN rates, the wallet-age source does not exist in production yet (all real results run age-unknown, cap 85), and activation means wiring V2 into live decision paths — a product change needing its own deploy + observation period. Next gate: log V1 vs V2 side by side on real production verifications (no decisions), measure FP/FN, then decide activation with Dev. Rollback is trivial by construction: V1 is the live code; V2 is imported by nothing live (only `lib/reputation.ts` imports it, and nothing imports that).
- Regression same day: trust-engine 67/67, score 10/10, social 76/76, tsc clean, eslint clean.

## Trust Engine V2 — SHADOW MODE em produção (2026-12-18)

Status: **V2 em shadow + opt-in experimental em produção. V1 continua a ÚNICA decisão.** Detalhes em `TRUST-ENGINE.md` § "SHADOW MODE em produção".

- Novos: `lib/wallet-age.ts` (fonte de idade: busca binária do primeiro bloco com nonce ≥ 1 nos RPCs públicos de Ethereum; validado ao vivo 4/4 — endereço longo 4095 dias, carteira nova null, determinístico), `lib/trust-shadow.ts` (registro agregado, flag `SPIRALID_TRUST_SHADOW`, campo experimental), tabela aditiva `v2_trust_shadow` (sem endereço/pass/Discord/IP/fingerprint), `scripts/test-trust-shadow.ts` (20/20), `scripts/validate-wallet-age.ts` (4/4).
- Ligado em: `POST /api/auth/verify` e `POST /api/pass/recheck`. Opt-in experimental: `experimentalTrustV2: true` no body do verify → campo extra `trustV2Experimental` (marcado experimental, nunca muda score/selo).
- Não ligado: caminho do Discord (`getFreshPassScore`) — pendência conhecida.
- Testes no dia: trust-engine 67/67, score 10/10, social 76/76, discord 32/32, validate-trust-v2 18/18, test-trust-shadow 20/20, validate-wallet-age 4/4, `tsc` limpo, `eslint` limpo, `next build` ok.
- Decisão: V1 oficial. Falta amostra representativa de verificações reais, taxa de `wallet_age_known` no tráfego real, e shadow do Discord.

### Production publish (2026-12-18 ~07:47 -03)
- Production deployment: `dpl_5GKqAxWBHgz6dBKwRHy7Q1nhg1di` (target production, READY). Rollback preserved, not deleted: `dpl_3Rq3gtnJHiVuT2LLgthc4NNeqThr` (still READY).
- No env/credential changes, no new services, no charges. Design/data/login untouched.
- Production verification (curl, ~07:48 -03): `/api/health` 200 healthy (database up 2 ms, rpc up, rateLimit up); `/`, `/verify`, `/discord`, `/trust`, `/pricing`, `/api/verify/demo` all 200 (demo 0.92, verifiedHuman); `POST /api/auth/verify` with empty body 403 CSRF_REJECTED as designed (new route code loads, no 500); apex `spiralid.com/` 308 to www as designed; sitemap 0× `giveaway` (intentional). No rollback needed — no regression observed.
- Shadow table `v2_trust_shadow` is created by `ensureSchema` on the next real verify/recheck (additive, IF NOT EXISTS); no shadow rows exist yet because no real verification has run since deploy — expected.

## Stage 3 — Estabilidade do Node.js + Stage 4 — Desempenho do banco (2026-12-18, dev only, não publicado)

Status: **implementado localmente, 534 checks, 0 falhas** (`tsc` limpo, `eslint` 0 erros, `next build` ok). Não publicado — deploy fica com o coordenador (Preview → verificação → produção).

Stage 3 — o que foi corrigido (auditoria encontrou o resto já certo: Discord/RPC/OIDC já tinham `AbortSignal.timeout`, score já é paralelo com dedup+cache, `after()` já usado no followup do Discord):
- `lib/db.ts`: `pool.on("error")` — erro de cliente idle (ex. Neon fecha socket) não derruba mais a instância; pool com `idleTimeoutMillis: 10_000`, `allowExitOnIdle: true`, `maxUses: 7_500`; `databaseUrl()` prefere o endpoint pooled (`-pooler`) da Neon quando configurado.
- Cold start: `backfillShortCodes` não bloqueia mais a primeira request (antes: até 500 UPDATEs sequenciais aguardados no `ensureSchema`); agora roda em background, com guarda de concorrência, lote de 100. Passes novos já ganham `short_code` no insert — o backfill só cobre linhas legadas.
- `lib/auth-identity.ts` e `lib/oidc.ts`: `ensureIdentitySchema`/`ensureOidcSchema` re-executavam o DDL inteiro a cada chamada; agora com promise em cache (mesmo padrão de `ensureConnectSchema`/`ensurePasskeySchema`) — um round-trip a menos por request de auth/OIDC, quente ou frio.
- Novo `instrumentation.ts`: handlers log-only de `unhandledRejection`/`uncaughtException` (nunca `process.exit`) + `onRequestError` com digest; confirmado empacotado em `.next/server/instrumentation.js`.
- `maxDuration = 30` em `app/api/verify/[id]`, `app/api/zk/verify`, `app/api/auth/verify`, `app/api/pass/recheck` (mesmo teto que as rotas de Discord/Stripe já usam em produção).

Stage 4 — 9 índices novos, todos `CREATE INDEX IF NOT EXISTS`, nada destrutivo:
- `lib/db.ts`: `v2_discord_grants(discord_user_id)` (join/delete por usuário não usava a PK), `v2_rate_limits(expires_at)`, `v2_revoked_sessions(expires_at)`, `v2_revoked_credentials(expires_at)`, `v2_zk_commitments(expires_at)` (pruning por expiração), `v2_stripe_orders(subscription_id, created_at DESC)` (latest-order sem sort), `v2_passes(is_public) WHERE is_public` e `v2_social_passes(is_public, is_sealed)` (counts do explorer).
- `lib/connect-server.ts`: `v2_revoked_tokens(expires_at)`.

Testes: novo `scripts/test-stage34.ts` — **32 passed, 0 failed**. Regressão no mesmo dia: score 9, shield 22, reputation 21, trust-engine 67/67, sdk 15, passkey 24, social 76, discord 32, p1p2 37, credential 9, wallet-sign 8, connect 47, oidc 38, auth-identity 11 (+7 skipped, sem `DATABASE_URL`), trust-shadow 32/32, pass-qr 32, discord-deep-link 11, zk 11/11. Total 534 checks, 0 falhas.

Pendente / precisa de Dev ou da Preview (não dá para provar local, sem `DATABASE_URL` neste ambiente):
- Os 9 índices e o DDL nunca rodaram contra um banco real aqui — rodam via `ensureSchema` na primeira request da Preview (`IF NOT EXISTS`, seguro). Confirmar na Preview: índices em `pg_indexes` e latência do `/api/health`.
- Ganho real de cold start em ms só se mede na Preview/produção.
- `v2_auth_codes` e `v2_identity_nonces` expirados nunca são podados (não existe query de limpeza) — não mexido: muda semântica de ciclo de vida de auth; decidir se entra poda oportunista como a do rate-limit.
- `maxDuration = 30` assume o plano Vercel permite (as rotas atuais já publicam com 30, então é consistente — confirmar no deploy da Preview).

## STAGE 7 — Trust Engine V2 evolution (shadow/parallel only, 2026-12-18)

Local/dev only in this step; nothing deployed by this agent. **V2 stays shadow/parallel: it decides no seal, no eligibility, no `verifiedHuman`, no Discord grant.** Details in `TRUST-ENGINE.md` § "SHADOW MODE em produção".

### What changed

- **Wallet-age source coverage — multi-chain (`lib/wallet-age.ts`):** new `lookupWalletAgeDaysMultiChain` — earliest first sent-tx across Ethereum, Polygon, Base, Arbitrum, Optimism in parallel (same public RPCs the score already uses, no new service/key). Per-chain failure/timeout only makes that chain unknown; returns null only when no chain knows any activity. The Ethereum-only `lookupWalletAgeDays` is unchanged (validated baseline). `startWalletAgeLookup` (shadow path) now defaults to multi-chain.
- **Discord shadow (`lib/discord.ts`, `lib/trust-shadow.ts`, `lib/db.ts`):** `getFreshPassScore` starts the age lookup in parallel with the live score re-read and records the shadow row when a live read happens (2 s age budget, inside the route's deferred flow). The fresh-score path records nothing (no new observation). Rows carry `source` (`'web'` | `'discord'`); the column is additive (`ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'web'`).
- **Metrics (`lib/trust-shadow.ts`):** new `trustShadowMetrics` — totals, `sealedLowSybil` (V1-sealed AND V2 low-sybil-cost — the FP/FN watch number), `ageKnownRate` (age-source coverage), breakdowns by age tier and by source. Aggregate SQL only, no individual rows.

### Tests run (local, 2026-12-18) — real numbers

- `bun scripts/test-trust-shadow.ts` — **32/32 passed** (was 20: + multi-chain stubs, source tracking, metrics incl. DB-failure → null).
- `bun scripts/validate-wallet-age.ts` — **8/8 passed** (was 4: + multi-chain live — long public address 4095 days both variants, multi-chain never younger than Ethereum-only, fresh wallet null both variants; multi-chain lookup took 8.0 s live).
- Regression same day: trust-engine **67/67**, validate-trust-v2 **18/18**, score **10/10**, social **76/76**, discord **32/32**, `tsc` clean, `eslint` clean on all touched files, `next build` passed.

### What remains / needs Dev

- Shadow needs real traffic to accumulate (dozens–hundreds of rows) before any FP/FN calibration; measure `ageKnownRate` via `trustShadowMetrics` once rows exist.
- Social (no-wallet) Discord path still has no shadow — V2 has no wallet input to compare there.
- Activation is still NOT proposed: sample too small, weights uncalibrated, needs Dev's explicit decision after the observation period.

## STAGE 8 — Spiral Connect evolution (OAuth/OIDC robustness, 2026-12-18)

Local/dev only in this step; nothing deployed by this agent. **No Apple UI re-added** — the demo still shows only Continue with Google (integrator placeholder) + Continue with Spiral ID; Apple backend code in `lib/oidc.ts` untouched (another agent's removal work already in tree; verified: no "Continue with Apple" button in `app/` or `components/`).

### What changed

- **Passkey status fixed (`lib/connect.ts`):** `passkeyStatus()` returned the stale `"pending-decision"` stub while real WebAuthn exists (`lib/passkey.ts` + routes). Now returns `{ status: "implemented", supported: true }` with the login-only caveat. The unused stub types were removed.
- **Per-scope consent (`app/connect/authorize/page.tsx`, `app/api/connect/consent/route.ts`, `lib/connect.ts`):** the authorize page now shows one checkbox per requested scope (checked by default; `openid` disabled-checked, always granted). The consent route narrows the grant with new pure helper `narrowScopes()` — subset of the request only, tampered/unrequested values dropped, so a tampered form cannot widen the grant. No `granted_scope` fields (older form) falls back to the full requested set.
- **Refresh-token reuse detection (`lib/connect-server.ts`):** presenting an already-rotated refresh token now revokes the whole token family for that subject (OAuth 2.0 Security BCP §4.12.2), not just the presented token. Trade-off documented in code: a client retrying a refresh after a lost response must sign the user in again.

### Tests run (local, 2026-12-18) — real numbers

- `bun scripts/test-connect.ts` — **53 checks passed** (was 48: + 5 `narrowScopes` checks, passkey status updated).
- `bun scripts/test-connect-e2e.ts` — **47 passed, 0 failed** (+1: replayed rotated token fails AND the replacement token is dead — family revoked).
- Regression same day: passkey **24/24**, trust-engine 67/67, score 10/10, social 76/76, discord 32/32, `tsc` clean, `eslint` clean on all touched files, `next build` passed.

### What remains / needs Dev

- Real-device browser passkey ceremony still untested (fake-authenticator tests only).
- No client registry UI / developer panel yet (registering production clients is still code-level via `registerConnectClient`).
- Full security review of the Connect flow before any test-env launch.

## STAGE 5 — Otimização das provas ZK (Groth16, 2026-12-18)

Local/dev only; nothing deployed by this agent. No security change:
the Groth16 math, circuit, trusted setup and verification rules are
untouched — only repeated work is skipped and artifacts are cached.

### What changed

- **Cached vkey + prepared points (`lib/zk.ts`):** `verifyZkProof`
  used to run `utils.unstringifyBigInts()` on the verification key
  and `fromObject()` the IC/alpha/beta/gamma/delta points on every
  call. Now both are built once per process (`zkVerificationKeyBig`,
  `preparedVkey`) and reused. Identical points, identical pairing
  check — only the parse is skipped.
- **Proof points parsed once (`lib/zk.ts`):** new `parseValidPoint`
  validates (curve membership + subgroup check, mirroring snarkjs
  proof_validation.js) and parses each of pi_a/pi_b/pi_c exactly
  once, instead of validating then parsing again.
- **Artifact caching (`lib/zk-prove.ts`, `next.config.ts`,
  `public/sw.js`):** wasm (1.7 MB) + zkey (500 KB) served immutable
  (`Cache-Control: public, max-age=31536000, immutable`) under
  versioned URLs `?v=<ZK_ARTIFACT_VERSION>`; the service worker
  caches them too. A new ceremony bumps the version and busts every
  cache. `preloadZkArtifacts()` warms the download + snarkjs import
  after a commitment is registered, so the prove click reuses it.
- **Bench (`scripts/bench-zk.ts`, new):** prove, verify cold (first
  call: curve build + vkey parse), verify warm (steady state),
  Poseidon. Follow-up fix by the finishing agent: the script hung
  after printing because snarkjs keeps worker threads alive — now
  ends with `process.exit(0)`.

### Measurements (this VM, noisy — compare same machine only)

| | Before Stage 5 | After Stage 5 | Re-run 2026-12-18 ~18:15 UTC |
|---|---|---|---|
| prove | ~604 ms | ~699 ms | 580 ms / 738 ms (two runs) |
| verify cold | ~160 ms | ~121 ms | 142 ms / 166 ms |
| verify warm | ~20 ms | ~19 ms | 19–21 ms |
| Poseidon commitment | ~0.15 ms | ~0.2 ms | 0.15–0.2 ms |

The pairing + multi-exp dominate warm verify, so the parse cache is
a small absolute win; the large wins are artifact caching (2.2 MB
not re-downloaded) and preload. `ZK-DESIGN.md` §2.3 updated from the
stale "~190ms cold / ~50ms warm" to the measured values.

### Tests run (local, 2026-12-18) — real numbers

- `bun scripts/test-zk.ts` — **15 passed, 0 failed** (was 11: +3
  artifact-version checks, +1 warm-cache re-verify). Proving 655 ms
  in the suite run. Tampered proof and wrong-audience proof still
  rejected; band 1 vs threshold 2 and band 0 vs threshold 1 still
  fail to prove.
- `bun scripts/bench-zk.ts` — exits 0, output above.

### What remains / needs Dev

- Multi-party ceremony (or PLONK migration) before calling the setup
  "ceremony-backed" — still a single-operator local ceremony, stated
  honestly on /trust and in `ZK-DESIGN.md` §5.
- Real-phone proving time unmeasured (target < 10 s, mid-range phone).

## STAGE 6 — Integrações Stripe e Discord (2026-12-18)

Local/dev only; nothing deployed by this agent. No real purchases,
no real Discord sends — all tests use a fake DB and a stubbed fetch.

### What changed

- **Stripe webhook dedup (`lib/stripe.ts`,
  `app/api/stripe/webhook/route.ts`, `lib/db.ts`):** new table
  `v2_stripe_events (event_id PK, event_type, received_at)` and
  `recordStripeEvent()` — the INSERT is the check, so a Stripe retry
  (or double delivery) of an already-seen event is acknowledged
  without reprocessing. On fulfillment failure the webhook still
  answers 500 (Stripe retries) and `releaseStripeEvent()` deletes
  the dedup row first, so the retry reprocesses instead of being
  skipped as a duplicate. A DB error during dedup fails open
  (returns true) because the handlers are idempotent. The webhook
  also rejects oversized bodies (413, from the header alone, before
  buffering; 64 KB cap) and keeps the per-IP rate limit before
  signature verification. Follow-up fix by the finishing agent:
  dedup rows are pruned best-effort after a successful handling
  (older than 90 days, `v2_stripe_events_received_at_idx` index) —
  the table was otherwise unbounded.
- **Atomic claim (`lib/stripe.ts`,
  `app/api/stripe/claim/route.ts`):** `tryClaimOrder()` is a single
  guarded UPDATE (`guild_id IS NULL OR guild_id = $1`) — two
  concurrent claims for different guilds can no longer both pass
  the checks and steal the plan; re-claim to the same guild stays
  idempotent. It runs before `setGuildPlan`, so a failed plan
  assignment leaves the order claimed to this guild and a re-claim
  retries the assignment instead of failing as "already claimed".
- **Discord REST retries (`lib/discord.ts`):** `grantRole` /
  `removeRole` go through `discordRest()` — 429 (honoring
  Discord's Retry-After header or `retry_after` body, capped at
  10 s) and 5xx/network errors retry up to 3 attempts with a small
  backoff; other 4xx fail fast. Retries never change the request
  (same method + path), so a retried PUT/DELETE is idempotent. The
  interactions route already defers slow work with `after()` and
  falls back from editing the original response to posting a fresh
  followup message.

### Tests run (local, 2026-12-18) — real numbers

- `bun scripts/test-stripe.ts` — **25 passed, 0 failed** (was 13:
  +12 dedup + atomic-claim checks against a fake DB emulating the
  exact SQL guards).
- `bun scripts/test-discord.ts` — **44 passed, 0 failed** (was 32:
  +12 retry checks with stubbed fetch: 429 retries once, two 5xx
  then success, persistent 429 gives up after 3 attempts, 403/404
  fail fast with 1 attempt, network error retries).
- Full regression same day (finishing agent): stage34 32, p1p2 37,
  social 76, score 10, trust-engine 67/67, connect 53, oidc 38,
  auth-identity 11 (+7 skipped, no `DATABASE_URL`), trust-shadow
  32/32, pass-qr 32, discord-deep-link 11, credential 9,
  wallet-sign 8, shield 22, reputation 21, sdk 15, passkey 24,
  zk 15, stripe 25, discord 44 — **582 checks, 0 failures**.
  `tsc` clean, `eslint` 0 errors (4 pre-existing warnings, none in
  Stage 5/6 files), `next build` passed.

### What remains / needs Dev

- **First real Stripe purchase** — webhook-500/claim path is proven
  only with a mocked no-DB failure, not with a real US$ 9 payment.
- **`guild_id` metadata on the Payment Links is not set** (Stripe
  dashboard, Dev). Until then, session_id + email remains the claim
  proof — anyone with the receipt can claim first.
- **Webhook alerting** — failure is logged + 500 (Stripe retries
  and shows the failed delivery); no separate alert channel.
- Discord bot still untested against the real Discord API (retries
  proven only with stubbed fetch); `/verify` social path and the
  real-device passkey ceremony remain pending as before.

## Ordem de implementação — 8 etapas (2026-12-18, publicado)

Dev enviou a imagem "Ordem de implementação" e autorizou publicar
("Já vai arrumando e publicando"). Detalhes em
`~/workspace/spiral-id-ordem-implementacao-2026-12-18.md`.

- Etapa 1 (segurança credenciais/APIs): rate limit no token Connect
  (60/min), segredos de cliente com HMAC+pepper, recover com limite
  por IP, limites em 15 rotas antes sem limite, headers 429.
  `test-stage1-stage2.ts` 30/30.
- Etapa 2 (firewall/bots): strikes de abuso (401 → 429), log
  estruturado; WAF pago da Vercel não contratado (decisão de Dev).
- Etapa 3 (estabilidade Node): handler `pool.on("error")`, pool
  endurecido, backfill fora do caminho da requisição, DDL cacheado,
  `instrumentation.ts`, `maxDuration = 30` nas rotas pesadas.
  `test-stage34.ts` 32/32.
- Etapa 4 (banco): 9 índices aditivos (`CREATE INDEX IF NOT EXISTS`).
- Etapa 5 (ZK): vkey/pontos parseados 1×/processo, artefatos
  versionados imutáveis + preload; verify quente 19–21 ms, frio
  142–166 ms; `test-zk` 15/15.
- Etapa 6 (Stripe/Discord): dedup de eventos, claim atômico, retry
  de cargo (429/5xx); `test-stripe` 25/25, `test-discord` 44/44.
- Etapa 7 (Trust Engine): idade multi-chain, métricas de shadow,
  shadow no Discord; V2 segue shadow/paralelo, nunca decide.
  `test-trust-shadow` 32/32, `validate-wallet-age` 8/8.
- Etapa 8 (Connect): consentimento por escopo, detecção de reuso de
  refresh token (revoga família); Apple fora da UI, backend
  preservado. `test-connect` 53, `test-connect-e2e` 47/47.
- Coordenador: tsc limpo, eslint 0 erros, `next build` ok; regressão
  final 582 checks, 0 falhas.
- Preview `dpl_EduAnVkBC1qy2AwW12RYx2LEMKmv` READY, verificado ao
  vivo (health healthy; 1ª chamada pós-deploy 503 cold start da Neon,
  resolvido sozinho). **Produção `dpl_8TemARsrUr3thTZkztXZRqN8E4UM`
  READY**, verificado ao vivo: health healthy (DB 35 ms), rotas 200,
  sem Apple na UI, app deslogado → sign-in, APIs 401/sem sessão.
  Rollback preservado: `dpl_6VyVXvAQFD6penJYHir8oLRXAYDV`. Sem
  regressão, sem rollback.

## Verificação — arquitetura nova (P1–P4), 2026-12-18 ~18:12 -03

- Base: revisão `~/workspace/spiral-id-verify-architecture-review-2026-12-18.md`. Dev autorizou implementar e publicar com as próprias palavras ("Pode fazer isso ID" ~17:35, "Pode fazer o deploy" ~17:47).
- P1: máquina de estados (`lib/verification.ts`, `v2_verifications`, `v2_human_check_tokens`, colunas aditivas em `v2_identities`); `isHumanVerified` removido do JWT; `/verify` e dashboard por estado; bar A do selo Verified Human (carteira + score ≥ 50 + human check fresco 30d + idade da carteira ≥ 90d); grandfathering: selo legado mantido enquanto o score está fresco, human check exigido na próxima revalidação de 90 dias; API com `verification.*` (5 campos); copy honesta em login/dashboard/selos/API/Connect/Discord/docs/ZK.
- P2: Turnstile gratuito, `POST /api/auth/human-check` server-side (siteverify, hostname/action/idade do token, nonce de uso único, anti-replay por hash, rate limit 5/h + 10/d por identidade); fail-closed sem chaves. Chaves `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` configuradas na Vercel (Production + Preview) antes do deploy.
- P3: Trust Engine V2 com evidência de human check + idade da carteira; decisão pura `evaluateVerificationV2` (bar A); flag `SPIRALID_TRUST_V2_DECISIONS` default OFF; shadow mantido; sem mudança de peso.
- P4: Stripe — achado P0 corrigido: webhook lia `spiral_plan`, mas os Payment Links ao vivo gravam `metadata.plan`; sem o fix nenhum pedido real seria registrado e todo claim daria 404. `guild_id` não cabe em metadata de Payment Link estático; webhook aceita `client_reference_id` — falta a decisão de produto do passo de guild-id na `/pricing`. Discord validado (87 testes). Credenciais por nome: `SPIRALID_CREDENTIAL_SIGNING_KEY` presente (Production + Preview), `SPIRAL_ID_SECRET` ausente.
- Coordenador: tsc limpo, eslint 0 erros, `next build` ok; regressão final 895 checks, 0 falhas.
- Preview `dpl_FaZWjc4wXD8SvxRs7CRqEPM9k2S2` READY (https://code-jotyj5xer-dev-res.vercel.app) — build limpo; conteúdo HTTP atrás do SSO da Vercel, não legível daqui (limitação do sandbox, não do deploy). **Produção `dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1` READY**, verificado ao vivo: health healthy (DB 4 ms), rotas 200, Google 307, `/api/auth/human-check` `configured:true` com site key real, app deslogado 307 → sign-in, APIs 401, Discord sem assinatura 401, `/trust` com o bar A escrito. Rollback preservado: `dpl_8TemARsrUr3thTZkztXZRqN8E4UM`. Sem regressão, sem rollback.
- Não provado ao vivo: fluxo completo com conta real (Google → human check real no navegador → vínculo de carteira → selo), primeira compra real (US$ 9), teste Discord em servidor real. O caminho `ok:true` do Turnstile precisa de um token real de navegador — o siteverify ao vivo foi provado com as chaves de teste públicas do Cloudflare (hostname `example.com` → rejeitado corretamente por hostname).

## Pendências do deploy dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1 — finalização (2026-12-18)
- **V2 calibragem (worker 1):** matriz 17 casos + endereços públicos reais; achado decisivo — o selo barato (V1 0,548) passa no bar A com 120 dias de idade (sybil 63,6), então `grant-verified-human`, `sybil-threshold-block`, `age-floor-calibration` e `burst-abuse-detection` ficam em **shadow**; habilitados com a flag ON só `deny-bar-a`, `confidence-label` (nunca `high`), `walletless-state` e `revocation-drop` — nenhuma decisão concede selo. Falta evidência objetiva: ≥100 linhas de shadow reais (≥30 seladas) para FP/FN + `walletAgeKnownRate`/`humanCheckKnownRate`; cobertura shadow de social/walletless inexistente (gap de modelo). Rollback da flag: unset, sem deploy.
- **Basic Verified utilizável (worker 2 + integração do coordenador):** Google/passkey + human check fresco → selo básico ("authenticated account + antibot check passed"), com credencial Ed25519 `level:"basic"` (`POST /api/pass/basic-credential`), `verification.basicVerified` na API, scope/claim `basic_verified` no Connect, e cargo distinto no Discord. Ligação fim a fim concluída pelo coordenador: tabela `v2_identity_discord_links` (1:1, UNIQUE nos dois lados), `linkBasic` em `app/api/discord/link/route.ts` (sessão de identidade + estado fresco, 409 em clash), `/setup basic_role` lido e persistido, `/verify` concede o cargo básico via `decideBasicGrant` (fail-closed para link novo quando o check expirou), `/check` mostra o estado básico, `/unlink` remove link + cargos. Fake DB estendido (identity links, basic_role_id); `test-discord` 92/92 (+5), `test-discord-basic-wiring` 21/21.
- **guild_id no pricing (worker 3):** passo de servidor na `/pricing` antes do Stripe; `POST /api/stripe/guild-check` valida admin server-side (bot no servidor + permissões via API do Discord, identidade via pass vinculado); `client_reference_id` carrega só o token assinado `sg1.<guildId>.<exp>.<hmac>` (HMAC-SHA256 derivado de `SESSION_SECRET`, TTL 2h) — nunca guild crua, que é pública e falsificável; webhook revalida HMAC+expiração+bot-no-servidor antes de auto-atribuir; claim revalida admin e a vinculação é imutável (409 `GUILD_MISMATCH`/`ALREADY_CLAIMED`). Raw snowflake/metadata não auto-atribuem mais (fail-closed). Stripe 71 + sandbox 75, 0 falhas, sem compra real.
- **Mobile/produção (worker 4):** produção `dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1` verificada ao vivo (~18:52 -03): health healthy, 20+ rotas 200/307/401 como desenhado, sitemap 13 URLs todas 200, zero Apple, zero `discord://`, logs sem erros. Chaves por nome: `SPIRALID_CREDENTIAL_SIGNING_KEY` presente, `SPIRAL_ID_SECRET` ausente, Turnstile + Google + Stripe webhook presentes. Sem screenshot Safari/WebKit daqui — roteiro de iPhone em `~/workspace/spiral-id-iphone-test-script-2026-12-18.md`.
- **Não provado ao vivo (segue pendente):** fluxo completo com conta real no navegador (Google → human check real → dashboard sem carteira → vínculo opcional → selo avançado), primeira compra real (US$ 9), teste Discord em servidor real (incl. endpoint de permissões do bot e o ramo `verified` do guild-check), testes DB-gated pulados (sem `DATABASE_URL` neste ambiente).
- **Publicação em produção (2026-12-18 ~19:20 -03): produção `dpl_6hJeB3TLwBn9RPoQYmNvpetRMaYu` READY** (target production, via `scripts/deploy-vercel.py production`). Rollback preservado: `dpl_5uJG5dUkUd21fjRYmkgNmMUqzFW1` (READY, `isRollbackCandidate: true`). Verificado ao vivo: health healthy (DB 855 ms cold start, rpc up, rateLimit redis up), `/`, `/verify`, `/auth/sign-in`, `/trust`, `/pricing`, `/docs`, `/connect/demo`, `/explorer`, `/giveaway`, `/api/verify/demo`, `/.well-known/jwks.json`, `/api/auth/human-check` 200; `/sign-in` 307, app deslogado 307, `/api/api-keys` 401, Discord sem assinatura 401, Google start 307; `configured:true` no human-check; `/pricing` com o passo de servidor; `/verify` com "Basic Verified" no HTML servido; novas rotas existem e falham fechado sem sessão/origem (403 CSRF/INVALID_ORIGIN via curl, esperado); sitemap 13 URLs; nenhum erro de runtime no novo deployment. **Sem regressão, sem rollback.** Relatório completo: `~/workspace/spiral-id-pendencias-dpl-5uJG-finalizacao-2026-12-18.md`.

## Correções 2026-12-19 (coordenador + 7 frentes) — Preview, NÃO publicado em produção

Briefing de Dev "CORREÇÕES DO SPIRAL ID" (11 itens). Relatório completo:
`~/workspace/spiral-id-correcoes-2026-12-19.md` (relatórios por frente em
`~/workspace/spiral-id-correcoes-2026-12-19/front-*.md`). Produção vigente
segue `dpl_9bEdwgm4vGH8Mz6CWj6Qo6GheQm9` (18/dez 22:43).

- **Node 22.x:** `package.json` `engines.node` `>=20` → `22.x`. O log do build da Preview confirma: "Skipping build cache since Node.js version changed from 26.x to 22.x" — os builds anteriores da Vercel usavam 26.x (o projeto estava com 26.x) apesar da recusa de Dev; o pin 22.x agora vale no build.
- **Edge Runtime:** 4 avisos → 0. `instrumentation.ts` virou casca fina com dynamic import de `instrumentation.node.ts` (handlers log-only); skip só quando `NEXT_RUNTIME === "edge"`. Build local e da Preview: 0 warnings; bundle Edge sem `process.on`.
- **Sitemap:** `/giveaway` incluído por decisão de Dev neste briefing (14 URLs); `/explorer` continua fora (sem aval).
- **Apple REMOVIDA DE TUDO por ordem direta de Dev em 2026-12-19** ("Quero ela fora de tudo sem Apple OK"): provider, rotas, handlers, env vars, testes e docs apagados (182 → 28 ocorrências no grep; restam só metadado iOS — `apple-touch-icon`, `apple-mobile-web-app-capable`, `-apple-system`, `AppleWebKit` — e o registro histórico neste arquivo). Código recuperável do git (Stelares/Spiral-PS). As menções à Apple neste arquivo são registro histórico das decisões de 2026-12-18, não estado presente.
- **Shield ligado (shadow) ao `/verify` do Discord** (caminho wallet): `evaluateShieldForVerify` + audit log append-only `v2_shield_decisions` (applicant só como hash SHA-256 com escopo). Decisão nunca aplicada em shadow — V1 continua a única decisão.
- **Bugs reais corrigidos:** (1) limite da API com chave travado em 300/min (guarda anti-chute antes da auth) → 600 (`API_KEY_RATE_LIMIT`); (2) Explorer rotulava "Verified Human" por selo legado (`isVerified`) → usa `verifiedHuman` (regra P1); (3) cache de `null` transitório de idade da carteira por 24 h → só buscas completadas são cacheadas; (4) `test-pass-qr.ts` quebrava com `DATABASE_URL` (checks "no-db" incondicionais) → DB-aware (35/35 com DB).
- **Docs:** 11 arquivos atualizados (sessão 30d, ZK/passkeys ao vivo, Stage 1+2 e P1/P2 publicados, bar A, `/giveaway` e `/explorer` ao vivo, `SPIRAL_ID_SECRET` deletado, preços US$9/29/49); posicionamento "The Trust Layer for the Internet" implementado na home como tagline discreta sob o H1 — **aguardando aval de Dev**, H1 "Prove you're human." intacto.
- **V2:** continua shadow + opt-in apenas; mapa por grep prova 0 usos de V2 em decisão; calibração segue sem amostra real (faltam ≥100 linhas de shadow, ≥30 seladas).
- **Testes finais (coordenador, 2026-12-19): 1244 checks passed, 0 failed** (38 suítes, com `DATABASE_URL` local `spiral_test`; 18 skips — 15 fluxos Discord-basic-wiring precisam de servidor+bot+guild ao vivo, 3 de verification-state). `tsc` limpo, `eslint` 0 erros (4 warnings pré-existentes), `next build` exit 0, 0 warnings. Bench ZK: prove ~433 ms, verify cold ~108 ms, warm ~12–13 ms. `validate-wallet-age` 8/8 (era 3/5 quando os RPCs estavam lentos — ambiente, não bug).
- **Preview de homologação: `dpl_4q4nwA1amH1rsaENLg6nocXbEjiw`** (https://code-8fuhhvagk-dev-res.vercel.app), READY, build 42 s, 0 warnings, 0 erros no log. Conteúdo HTTP atrás do SSO da Vercel — não legível daqui (limitação do sandbox, não do deploy); verificação de páginas precisa do navegador com sessão Vercel. O mesmo build foi verificado localmente (`next start`): home 200 com a tagline, sitemap 14 URLs (giveaway 1×, explorer 0×), `/giveaway` 200, Apple start 404 / callback POST 405, Google start 501 sem env (fail-closed), `/.well-known/zk-vkey.json` 200, `/api/verify/demo` 200 verifiedHuman.
- **Pendências que seguem para Dev:** teste passkey em aparelho real (P0), fluxo Google → Get Verified → assinar → dashboard em aparelho real, primeira compra real (US$ 9), cerimônia multi-party do ZK (plano concreto no relatório), decisão sobre o posicionamento, revogação sem endpoint/UI, expiração automática de selo, enforcement do Shield, webhooks (design-only), SDK sem publicar.

## Phases 1–6 — "Faça tudo" package (2026-12-26, local only, NOT published)

Dev approved the 6-phase plan and said "Faça tudo". All six phases were
implemented locally in sequence (one subagent per phase, coordinator
verification at the end). **Nothing in this section was published,
deployed to Vercel, or changed in production: no prod env vars, no prod
DB writes, no real Stripe purchase, no real MPC ceremony, no live
checkout for the new plan.** V1 score thresholds, seal rules and the
public API contract are unchanged. All new UI text, docs and comments
are in English; the design system is unchanged (black #000000, dark
olive, lime #bef264, existing tokens only).

### Phase 1 — UI trust (low risk)
- `components/ScoreBreakdown.tsx` (new, async server component) +
  `components/PassCard.tsx`: public Pass now shows the per-network
  breakdown (Ethereum 55, Polygon 22, Base 22, Arbitrum 18, Optimism
  18, Amoy testnet capped 5), breadth + balance bonuses, total, and
  points remaining to 50. Unavailable networks show "unavailable",
  never as zero; partial reads are labelled; demo/social passes get an
  honest explanation instead of a breakdown.
- `app/page.tsx`: "Where It Works" use-cases block (Discord
  communities, airdrop allowlists, forums & votes) + CTA "Try on
  Discord in 30 seconds" → `/discord`.
- `app/transparency/page.tsx` (new, in sitemap, linked from
  `components/Footer.tsx` and `app/trust/page.tsx`): legal entity,
  jurisdiction, team, security contact / bug bounty, audit / technical
  report. Only verified fact used: legal name UPPE STORE LTDA (Stripe
  account legal name). Jurisdiction, address, team, security contact
  and bug bounty are explicit "To be confirmed" placeholders;
  independent audit is stated as not yet published.
- Verified: `tsc` clean, `test-score.ts` 10/10, `next build` exit 0.

### Phase 2 — ZK docs + organisation
- `ZK-DESIGN.md` §5 rewritten (§5.1–§5.4): exact current single-operator
  local setup record, MPC migration summary, `ZK_ARTIFACT_VERSION`
  bump + rollback procedure, Groth16-MPC vs PLONK as an open decision
  with a recommendation for Groth16 MPC (removes exactly the current
  weakness, changes nothing else). §2.3/§8 corrected: Discord ZK-proof
  acceptance is not implemented yet.
- `circuits/README.md` (new): pinned versions (Circom 2.2.2, snarkjs
  0.8.0, circomlib 2.0.5), exact rebuild command, artifact inventory
  with sizes, serving/caching rules, vkey-vs-zkey verification.
  Honest correction recorded: a rebuild does NOT reproduce the shipped
  vkey (fresh randomness each run) — only the R1CS is reproducible.
- `scripts/zk-ceremony-mpc.md` (new guide only, no executable ceremony):
  sequential `powersoftau contribute` + `zkey contribute`, contributor
  checklist, transcript format, shipping/rollback, verifier/bot
  organisation note.
- `scripts/zk-check-artifacts.ts` (new, read-only): pinned versions,
  chunk hashes vs manifest, vkey-from-zkey vs `lib/zk-vkey.json`,
  artifact-version URL consistency.
- Verified: `tsc` clean, `test-zk.ts` 15/15, `zk-check-artifacts.ts`
  18/18. No ceremony run, no keys regenerated. Circom binary not
  installed on this machine (informational skip in the checker).

### Phase 3 — Score hardening, SHADOW ONLY
- `lib/anomaly.ts` (new, pure/deterministic): spike after long
  inactivity (dormant ≥180d, ≥5 txs in 30d), gas-pattern change (≥3x
  mean move, ≥5 sampled txs per period), bridge-only usage (≥5 txs,
  ≥80% to known bridge/withdrawal contracts). Each returns named flag
  + 0–100 sub-score + reason; unknown inputs abstain, never flag.
- Score decay `applyScoreDecay`: 30-day grace, then −0.2%/day, floor
  0.5, display-only. Never changes the stored/live score, never
  auto-revokes any seal. Revalidation reuses `PASS_REVALIDATION_DAYS`
  (90d) + existing `POST /api/pass/recheck`.
- `lib/sybil-cluster.ts` (new, pure): groups wallets by shared first
  funder / funding tx hash; size, SHA-256-hashed members (first 12
  hex), risk label (≥10 high, ≥5 medium). Raw addresses never in
  output. Flag-only, no penalty.
- Shadow integration: `TrustEngineResult.experimental` (anomalies,
  decayedScore, revalidation, clusterFlag) only when the caller
  supplies `experimentalInput`; legacy score/composite identical
  with/without it. Not persisted to `v2_trust_shadow` (no columns —
  DDL deferred). `TRUST-ENGINE.md` Phase 3 section appended.
- Verified: `tsc` clean, `test-anomaly.ts` 50/50,
  `test-sybil-cluster.ts` 33/33, `test-trust-engine.ts` 86/86,
  `test-trust-shadow.ts` 85/85, `test-score.ts` 10/10.
- Blocked: gas/bridge/funding detectors and last-activity days have
  no production source — `lib/score.ts` reads only nonce + balance via
  public RPC, never a transaction list. Until an indexer exists they
  report "unknown". All thresholds are uncalibrated heuristics.

### Phase 4 — Multi-chain abstraction
- `lib/chain-adapter.ts` (new): `ChainAdapter` interface (id, label,
  family `evm|solana|bitcoin|other`, testnet, cap/scale, `live`,
  `fetchSignal`, optional test-only `testStub`), `ChainAdapterRegistry`,
  `ChainAdapterUnavailableError`.
- `lib/score.ts` refactored behind adapters: the 6 EVM networks are
  live adapters with identical caps/scales/RPC URLs/fallback/timeout.
  `scoreFromSignals` delegates to `scoreFromAdapterSignals`; all
  existing exports keep working. One real bug caught by the new test
  and fixed: breadth/balance bonuses now count only `family === "evm"`
  non-testnet adapters, so a future non-EVM adapter cannot earn EVM
  bonuses by accident.
- `lib/adapters/solana.ts` (new skeleton): `live: false`, cap/scale
  null (TBD), `fetchSignal` always rejects unavailable, test stub
  only, `solanaScoreContribution()` always 0. No Solana dependency,
  no live RPC, not in the live registry.
- Verified: `tsc` clean, `test-chain-adapter.ts` 27/27,
  `test-score.ts` 10/10, `test-trust-engine.ts` 86/86,
  `test-anomaly.ts` 50/50, `test-sybil-cluster.ts` 33/33.
- Blocked: Solana live needs Dev's decision on RPC endpoint, activity
  signal (no EVM-nonce equivalent — tx signatures must be counted
  another way), and cap/scale calibration.

### Phase 5 — Distribution + optional signals
- `lib/webhooks.ts` (new, pure): HMAC-SHA256 `timestamp.body` signing,
  timing-safe verification, 300 s replay window, multi-secret rotation,
  events `verification.granted` / `verification.revoked` /
  `verification.changed` (pass id/handle + seal + score band only —
  never wallet or exact score). Secret via
  `SPIRALID_WEBHOOK_SIGNING_KEY` env only, stored hashed.
  `emitWebhookEvent` is fail-open and never blocks the live flow.
- `lib/webhooks-delivery.ts` (new, local-only): in-memory queue,
  retries 1m/5m/30m/2h/8h, max 5 attempts, dead-letter, 10 s timeout,
  2xx-only, HTTPS-only endpoints from `SPIRALID_WEBHOOK_ENDPOINTS`.
  Disabled by default (`SPIRALID_WEBHOOKS_ENABLED=1` + ≥1 endpoint).
- Emission points (additive, fail-open): `lib/verification.ts`
  revocation, `lib/discord.ts` grant/remove-grant.
  `DEVELOPER-API.md` §4 updated from design-only to implemented-local
  (same signing contract).
- `sdk/webhooks.ts` (new) + `sdk/types.ts`: receiver-side verification
  over WebCrypto, same algorithm; SDK stays private 0.1.0, unpublished.
- `lib/optional-signals.ts` (new, pure): GitHub 3, ENS 2, Lens 2,
  Farcaster 3, total cap 10, opt-in per provider (no consent = 0,
  no record), only a scoped handle hash + coarse age band stored, no
  provider API calls, no OAuth. Light total (10) is below the V1 bar
  (50) by construction — never sufficient alone for Verified Human.
- Verified: `tsc` clean, `test-webhooks.ts` 47/47,
  `test-optional-signals.ts` 41/41, `test-sdk.ts` 15/15,
  `test-discord.ts` 92/92, `test-social.ts` 76/76.
- Blocked: no real receiver URLs/secrets exist; delivery queue is
  in-memory (needs persistent storage, secrets hashed only, before
  production); no endpoint management UI; provider OAuth for light
  signals not built.

### Phase 6 — Pricing, code only
- `lib/plans.ts`: `PlanId` gains `"growth"`; Growth $19/mo,
  `monthlyLimit: null`, `customMinScore: true`, `timeBoxed: false`.
  Free/Community/Campaign/Platform untouched.
- `app/pricing/page.tsx` + `app/pricing.css`: Growth card between
  Community and Platform ($0 / $9 / $19 / $29 / $49); grid 4 → 5
  columns on desktop. CTA is `mailto:support@spiralid.com` (same
  pattern as the other paid plans) — no live checkout, no
  `stripePaymentLink("growth")` call.
- `lib/stripe.ts`: `STRIPE_PRICE_IDS.growth = null`, explicit
  documented placeholder; `PRICE_ID_TO_PLAN` filters nulls, so a
  placeholder never maps to a paid plan. One real bug caught by the
  new test and fixed: the first `PRICE_ID_TO_PLAN` edit dropped the
  key/value swap (plan→price instead of price→plan).
- PAYG overage (documented only, not billed): `lib/api-keys.ts`
  `API_INCLUDED_CALLS_PER_MONTH` (Free 0, Community 100k, Growth
  500k, Campaign 250k/window, Platform 2M),
  `API_OVERAGE_RATE_USD_PER_1K = 0.5` (placeholder), pure helpers
  `apiOverageCalls` / `apiOverageCostUsd` (per started 1k block).
  No metering, no charges, no blocking — only the existing 60/min
  public and 600/min keyed limits are enforced. Documented in
  `DEVELOPER-API.md`.
- Verified: `tsc` clean, `test-plans.ts` 40/40, `test-stripe.ts`
  71/71, `test-score.ts` 10/10.
- Blocked: Dev must create the Growth product + $19/mo price in the
  Stripe dashboard, then replace the `null` and add
  `STRIPE_PAYMENT_LINK_GROWTH`. First real $9 purchase still unproven
  — this is preparation only.

### Coordinator final verification (2026-12-26)
- `bun run typecheck`: clean, exit 0.
- `bun run build`: exit 0; route table includes `ƒ /transparency`.
- Combined re-run: test-score 10/10, test-zk 15/15,
  test-trust-engine 86/86, test-trust-shadow 85/85, test-anomaly
  50/50, test-sybil-cluster 33/33, test-chain-adapter 27/27,
  test-webhooks 47/47, test-optional-signals 41/41, test-plans 40/40,
  test-sdk 15/15 — **449 checks, 0 failures**.
- Still needs Dev / a real browser: eyeball `/transparency`,
  `/pricing` (5-card grid) and the Pass breakdown on his iPhone;
  legal data for Transparency; Stripe Price ID for Growth; indexer
  source for funding clusters / gas history; real MPC contributors
  and the Groth16-MPC vs PLONK decision; webhook receiver URLs +
  secrets; first real $9 purchase.

## Preview defect fixes (2026-12-26, local + preview only)

Three defects found in the cloud-browser check of preview
`code-gk4z3b3mk-dev-res.vercel.app`, fixed and redeployed as preview
`dpl_DDSJrJUuSzvzitDzBMAJBS46VsP4` (https://code-44bt8yjpu-dev-res.vercel.app, READY).

- **Email typo:** `suport@spiralid.com` → `support@spiralid.com` in
  every occurrence repo-wide (13 files: `app/pricing/*`,
  `app/docs`, `app/status`, `app/support`, Stripe claim/guild-check
  routes, Discord interactions route, `lib/plans.ts`,
  `AUTH-CREDENTIALS-NEEDED.md`, `ROADMAP-PROGRESS.md`). Zero
  `suport` occurrences remain.
- **Growth card:** removed the duplicated "Custom minimum score for
  your server" line from the Growth $19 card only. Growth now lists
  Everything in Community, 500,000 included API calls / month, Email
  support. Verified in rendered HTML: the line appears once, on the
  Community card.
- **@demo breakdown:** new `DEMO_SCORE_BREAKDOWN` in `lib/pass.ts`
  (labelled demo data, sums to the demo score of 92: 74 activity +
  12 breadth + 6 balance) and `components/ScoreBreakdown.tsx` now
  renders it for the demo pass instead of "no wallet to read".
  Real wallet passes are untouched — they still show the live read.
  New `scripts/test-demo-breakdown.ts` (10 checks).

Verification: `bun run typecheck` clean; test-score 10/10,
test-plans 40/40, test-demo-breakdown 10/10, test-pass-qr 32/32
(2 skipped, no DB), test-pricing-modal 8/8 against a local dev
server; eslint clean on all changed files. Rendered-HTML checks on
the dev server confirmed 0 `suport@` on /pricing, Growth's three
items, and the @demo breakdown (42/55 Ethereum, total 92/100,
"0 — score bar met"). Preview content itself was not curl-checked
(Vercel SSO blocks anonymous reads) — needs the cloud-browser check.

## "Faça então tudo" — production deploy + shadow wiring + webhook queue (2026-12-26)

Dev authorised putting the finished work live where safe. Two
production deploys, both verified live on spiralid.com (curl, not
just build logs). Rollback point preserved, never deleted:
`dpl_GGuoCr1VMJTzcdwavyobUaCWKU1n` (previous production).

### Pre-flight (before any deploy)
- `SPIRALID_CREDENTIAL_SIGNING_KEY` confirmed set for
  production+preview via Vercel `filter_project_envs`.
- DB TLS: `SPIRALID_DB_TLS_VERIFY=1` for production+preview;
  `SPIRALID_DB_CA_CERT` is NOT set — and is NOT needed: the live
  production health check before the deploy already showed
  `database: up` running this exact TLS code (P1-3, shipped
  2026-12-18, `rejectUnauthorized: true`, no CA), so the Neon
  provider cert is system-trusted. Pre-flight passed on live
  evidence, not on the CA cert's presence.

### Deploy 1 — Phases 1–6 live
- Deployment `dpl_Cnq7szNJ2sXjvfY36vQ8Kcidmrqg`, target production,
  READY, aliases include spiralid.com. 1 file changed uploaded
  (326 total, manifest).
- Live verification: `/api/health` 200 healthy (database up, rpc
  up, rateLimit up); `/` 200 with "Where It Works" + "Try on
  Discord in 30 seconds"; `/transparency` 200; `/pricing` 200 with
  Growth $19; `/@demo` 200 with the per-network breakdown
  (Ethereum 42/55, Polygon 12/22, Base 11/22, Arbitrum 7/18,
  Optimism 1/18, Amoy 1/5; bonuses +18; total 92/100;
  "0 — score bar met"; "Demo data").

### Deploy 2 — shadow wiring + webhook queue live
- Deployment `dpl_2zqHVFbsXyYzvdmnFHj54QvzBXBq`, target production,
  READY. 329 files in manifest.
- Live verification after READY: `/api/health` 200 healthy
  (database up, rpc up, rateLimit up); `/`, `/transparency`,
  `/pricing`, `/@demo` all 200 with the same content as deploy 1.
  First health check after the deploy showed database latency
  ~1.2 s (cold start + first `ensureSchema` run creating the new
  table); the service stayed healthy throughout.

### Shadow wiring (logging-only, decides nothing)
- `recordTrustShadow` gained `experimental?: boolean` (default
  false) + `scoreUpdatedAt`. When true it auto-builds the Phase 3
  experimental input from only what is known: activity-spike with
  `walletAgeDays` and dormant/recent unknown (detector abstains),
  `daysSinceLastActivity: null`, revalidation from the caller's
  timestamp; gas/bridge/cluster omitted (no source). One aggregate
  log line per observation, no address/pass/Discord/wallet/score
  in it. Shadow DB row unchanged, no DDL.
- Solana: pure `solanaShadowObservation()` (`live: false`,
  points 0) in the log line; the live `chainAdapterRegistry`
  stays EVM-only (comment in `lib/score.ts`).
- Call sites: `/api/auth/verify` (`scoreUpdatedAt: new Date()`,
  fresh read), `/api/pass/recheck` (stored `updated_at` read
  before the shadow call, behavior-neutral reorder),
  Discord `getFreshPassScore` live re-read (pre-read timestamp).
  Fresh-stored Discord path still records nothing.
- Tests: `scripts/test-shadow-experimental.ts` 28/28 (V1
  composite identical with/without experimental, 88.8 = 88.8).
  Regressions: trust-engine 86/86, trust-shadow 85/85, score
  10/10, discord 92/92, anomaly 50/50, sybil-cluster 33/33,
  webhooks 47/47. `bun run typecheck` clean (re-verified by the
  coordinator before deploy 2).

### Persistent webhook queue (disabled by default)
- Additive table `v2_webhook_deliveries` in `ensureSchema`
  (`UNIQUE(endpoint_id, event_id)` idempotency, index on
  `(status, next_attempt_at)`).
- `lib/webhooks-queue-db.ts`: `enqueueDeliveryDb` (idempotent),
  `processDueDeliveriesDb` (FOR UPDATE SKIP LOCKED, same signing
  + retry schedule as the in-memory queue, 5 attempts then
  dead-letter), `listDeadLetteredDb`, `emitWebhookEventDb`
  (enqueues only when delivery is enabled + db present).
  Only endpoint ids stored — no raw secret ever reaches the DB.
- Wired at both emission sites: `lib/verification.ts`
  (revocation) and `lib/discord.ts` (grant/remove-grant).
  Delivery stays disabled: no endpoints configured, so enqueue
  never runs and no HTTP ever leaves.
- Tests: `scripts/test-webhook-queue-db.ts` 44/44.

### Still interface-only (no data source exists)
Gas-pattern change, bridge-only usage, funding-cluster detection
and last-activity decay: the detectors abstain (`dataKnown=false`,
decay factor 1) because `lib/score.ts` reads only txCount/balance
— no tx-history/indexer exists. Solana stays a skeleton
(`live: false`, no RPC, no calibrated cap/scale).

### NOT done (unchanged, needs Dev only)
- Transparency legal data: jurisdiction, registered address,
  team, security contact, bug bounty decision — still
  "To be confirmed" on the live page. Nothing invented.
- Stripe: no Growth product/price created, no
  `STRIPE_PAYMENT_LINK_GROWTH`; `STRIPE_PRICE_IDS.growth`
  stays `null`. First real $9 purchase still unproven.
- No real MPC ceremony; Groth16-MPC vs PLONK still an open
  decision; no MPC contributors yet.
- No indexer/tx-history source chosen (blocks gas/bridge/
  cluster/last-activity signals).
- No webhook receiver URLs or secrets configured (delivery
  disabled by default).
- V1 thresholds, seal rules, API contract, Trust Engine V2
  activation: all unchanged — V1 remains the only decision.

## Growth Stripe checkout — live (2026-12-26)

- Stripe (live, account Spiralid acct_1CYoFmBDLJgwjfhR): the Growth
  product, $19/mo price and Payment Link already existed when the
  work started (found by idempotency check, nothing duplicated):
  product prod_VspwJBIwtghEMu "Spiral ID Growth"
  (metadata plan=growth), price price_1Ur4H7BDLJgwjfhREuFGKZd7
  ($19.00/month USD, recurring, active), Payment Link
  plink_1Ur4HLBDLJgwjfhRg0sRpuXO (metadata plan=growth,
  after_completion redirect to /pricing/success?session_id=
  {CHECKOUT_SESSION_ID}, same as the other plans). No product,
  price or link was created; no existing price was changed.
- Code (already wired in the tree when the task started; verified,
  not re-done): lib/stripe.ts STRIPE_PRICE_IDS.growth = real price
  id + header comment; Vercel env STRIPE_PAYMENT_LINK_GROWTH set
  for production + preview; app/pricing/page.tsx Growth href =
  stripePaymentLink("growth") ?? mailto fallback; pricing-grid
  cast is Exclude<PlanId, "free"> (accepts growth);
  GuildStepDialog + /api/stripe/guild-check accept growth
  (plan-generic). Pricing note no longer says Growth starts by
  email. Webhook maps the Growth price to the growth plan via
  planFromPriceId and metadata plan=growth, so a paid Growth
  order fulfills and claims like the other plans.
- Verification: bun run typecheck clean; test-stripe 71/71,
  test-plans 40/40, test-score 10/10. Local dev render of
  /pricing: 200, Growth Payment Link URL present in the HTML, no
  Growth mailto fallback present. Preview dpl_7NSupcfXnXkS8BaKU3HPPKtEd8TB
  (https://code-7rbllo5s0-dev-res.vercel.app) READY — content not
  checkable by anonymous fetch (Vercel SSO). Production
  dpl_3yuCpADuuALrArUeo2TZLpkTuYZw READY; live /api/health
  healthy (database up, rpc up, rateLimit up); live /pricing
  shows the Growth $19 card. Rollback deployment preserved.
- Still to confirm in a live browser (click-through): Start
  Growth -> guild dialog -> Skip -> Stripe checkout shows
  "Subscribe to Spiral ID Growth" $19/month. No payment was
  made; first real purchase (any plan) is still unproven.

## Alchemy HistoryProvider — local only (2026-12-26)

- Dev chose Alchemy as the indexer. Built key-less, local only:
  no deploy (preview or production), no Vercel env change, no
  Stripe/pricing change. No API key exists yet — live
  verification waits for the key.
- New `lib/history-provider.ts`: `HistoryProvider` interface in
  the `ChainAdapter` spirit (per-chain `getTransfers(address)`
  returning normalised transfers — hash, from, to, value,
  timestamp, chain — plus a sampled receipt read for gas, max
  20 most recent txs per chain). Pure derivation
  (`deriveHistoryFeatures`): first-funder hash, first/last
  activity days, dormancy + recent count, bridge share over a
  curated known-bridge set, gas means per period. Only derived
  features are ever kept — never raw tx lists, never raw
  addresses (first funder is a SHA-256 hash, first 12 hex).
- Known-bridge set (verified 2026-12-26 against the protocols'
  own docs, not from memory): Optimism + Base L1StandardBridge,
  Arbitrum L1/L2 GatewayRouter, Polygon PoS RootChainManager +
  predicates, Across SpokePool (Ethereum), L2StandardBridge
  predeploy 0x4200…0010 (Optimism/Base). Third-party bridges
  (Stargate, Wormhole, cBridge, Hop, Li.Fi, Socket) are NOT in
  the set yet — the bridge share is a lower bound and fails open.
  Note: an earlier draft had the Base bridge as …2c4b — wrong;
  the docs say …2c35.
- New `lib/history/alchemy.ts`: Alchemy adapter — Transfers API
  (`alchemy_getAssetTransfers`, paginated, newest first, 2
  pages of 1000 per direction per chain, categories external /
  internal / erc20) for from/to/value/timestamp; one batched
  `eth_getTransactionReceipt` call for the 20 most recent
  transfers per chain (the Transfers API returns no gas).
  Endpoints are Alchemy's per-chain JSON-RPC subdomains
  (`<network>.g.alchemy.com/v2/<key>`) for all 6 score chains
  incl. Amoy. Key ONLY from `SPIRALID_ALCHEMY_API_KEY`; when
  absent the provider reports unavailable and everything
  abstains exactly as today. The key never appears in a log or
  an error (errors name chain + HTTP status only).
- Shadow wiring only: `recordTrustShadow` accepts the wallet
  address (`historyAddress`, passed by the three existing call
  sites — /api/auth/verify, /api/pass/recheck, Discord
  getFreshPassScore) and, when experimental is on and the key
  is configured, fetches history within a 5 s budget and builds
  the experimental input from the derived features (spike /
  gas / bridge / last-activity decay now measured instead of
  unknown). On any failure, timeout, or missing key it falls
  back to the Phase 6 auto-build (all unknown). V1 score,
  V2 composite, seals, shadow row and the aggregate log line
  are unchanged — the log-line format is pinned by
  test-shadow-experimental and still matches byte-for-byte.
  The derived features ride on `experimental.history`
  (hashes/days/stats only). The cluster flag stays null: a
  single wallet's first funder is a batch input for later, not
  a cluster on its own.
- Tests: new `scripts/test-history-alchemy.ts` 65/65 (fixtures
  only — stub fetch, no network, no real key): pagination +
  page cap, normalisation (null `to`, unparseable dropped),
  self-transfer de-dup, receipt cap 20 + batched call, missing-
  key abstention, key never leaks, derived features (first
  funder hash, dormant 370d, bridge 13/16, gas 10 → 40 gwei),
  decay on a quiet wallet, shadow wiring (V1 identical with /
  without history, failing provider degrades to unknown, no
  fetch attempted without a key). Regressions: anomaly 50/50,
  sybil-cluster 33/33, trust-engine 86/86, trust-shadow 85/85,
  score 10/10. `bun run typecheck` clean, ESLint clean on the
  touched files.
- Still blocked on Dev: create a free Alchemy account + an app
  with the 6 networks enabled (Ethereum, Polygon, Base,
  Arbitrum, Optimism, Amoy) and set `SPIRALID_ALCHEMY_API_KEY`
  in Vercel (production + preview) — never in chat. Then: live
  verification of a real wallet's history-fed shadow signals
  and a preview deploy. No card is needed for the free tier.

## Deploy — Alchemy HistoryProvider (2026-12-26 ~21:05 -03)
- Pre-flight: `SPIRALID_ALCHEMY_API_KEY` confirmed set for production + preview (names only, value never read); `SPIRALID_CREDENTIAL_SIGNING_KEY` set for production + preview. Rollback `dpl_GGuoCr1VMJTzcdwavyobUaCWKU1n` preserved, never touched. Typecheck clean before deploy.
- Preview `dpl_EeKqCmAnL5RLgdNvTfyyGENa6Hm9` (https://code-7kdimpr7r-dev-res.vercel.app), READY. Verified via authenticated fetch: /api/health 200 healthy (database/rpc/rateLimit up), / 200 with "Where It Works" + "Try on Discord in 30 seconds", /pricing 200 with Growth $19 + Stripe link, /transparency 200 with UPPE STORE LTDA, /@demo with "Demo data" + 92. No runtime errors (1h); no logs on the preview deployment (shadow path not exercised — no verify/recheck traffic).
- Production `dpl_7J6XfGqf9q6u4UKQKqixoxjgGHuW`, READY, target production, alias spiralid.com. Verified live on spiralid.com: same five checks, all 200 with the same content markers; no runtime errors (1h).
- STILL UNVERIFIED (stays for Dev's own test): end-to-end history-fed shadow signals for a real wallet — needs a real wallet verification flow; not claimed. The integration is shadow-only and abstains without the key, so nothing changes for users until that test.

## Audit fix pass — "corrigir tudo" (2026-12-27 ~02:30 -03)
- Audit: `~/workspace/your_files/auditoria-spiral-id-2026-12-26.md` (5.0/10, ~32% rigorous). All 18 fix items attempted; 17 done in code + live, 1 recorded as not possible (see below).
- Fixed: (1) `GET /api/verify/@demo` 200, demo API score 92 like the page; (2) home/Pricing state the full 4-leg seal rule, "no exceptions" removed, slider fixed, seal rule on /transparency; (3) "One pass per person, enforced" removed; (4) Discord Verified Human role now requires the full seal (score + fresh human check + wallet 90d) via `decideVerifiedHumanGrant()` in `lib/discord.ts`, all grant sites aligned, UNIQUE DDLs confirmed existing; (5) Pricing x Docs checkout contradiction resolved, README Growth + /giveaway, `.env.example` + `STRIPE_PAYMENT_LINK_GROWTH`, /support "issued by hand", /pricing/success claim wording unified; (6) no-DB verify fail-closed (`verifiedHuman:false`, never legacy score seal); (7) webhook drain live: `POST /api/webhooks/drain` (401 without secret) + inline best-effort drain + `vercel.json` daily cron 02:00 UTC (Hobby max) + `CRON_SECRET` and `SPIRALID_WEBHOOK_DRAIN_SECRET` set in Vercel (Production + Preview, sensitive, values never recorded); (8) /status SSR + `v2_health_samples` (5-min atomic guard) + 30d uptime % + incidents, /explorer in sitemap; (9) JSON-LD Organization + WebSite, robots disallow /auth/, sitemap lastmod, `<label>` finding was a false positive (no form controls on those pages); (10) `/.well-known/security.txt` -> legal@spiralid.com, bounty draft unified; (11) internal PT notes moved to `~/workspace/spiral-id-v2-internal-notes/` (6 files, content preserved, in-repo links updated); (12) DNS: spiralid.com has NO MX records (8.8.8.8 + 1.1.1.1) — no @spiralid.com mailbox can receive mail; needs Dev's mail provider; (13) github.com/Spiral-ID is a user account holding only the old pre-v2 SDK, NOT this code; `Stelares/Spiral-PS` is private — Transparency "Open source" card now says "To be confirmed", footer + docs GitHub links removed (zero `github.com/Spiral-ID` left in repo); (14) no live claims for optional signals/Solana existed to remove; (15) Growth "500,000 included API calls" removed, PAYG marked roadmap; (16) uptime cron already existed (`spiral-id-uptime-monitor`, 30 min, enabled) — no duplicate created; (17) Approve button: local Connect files match the audit description exactly — Dev's fix is NOT in this repo (likely SPIRXA-side); Connect flow untouched, route verified live (guard responds).
- Caveats: demo API is now the only 0-100 response (real wallets/passes return 0-1 per the documented contract) — full 0-100 API migration is a breaking change needing Dev's decision. `test-zk-full-tmp.ts` (live production ZK flow) not run in this pass; `test-zk.ts` 15/15 + `test-zk-live.ts` 8/8 against production passed. Community Verified role still shares the guild's single configured Discord role object with Verified Human (wording-level ambiguity, predates this fix).
- Checks: `bun run typecheck` clean; `bun run build` exit 0; test suite 52/54 scripts pass (2 live-ZK scripts deferred as above); server-dependent tests re-run green against a local server with SESSION_SECRET set (production `next start` without it rejects all sessions by design — test-harness note, not a regression).
- Preview `dpl_EtidD27f8ngrjPv9edFVL3im6qdx` (https://code-61h54rrzv-dev-res.vercel.app), READY. Anonymous curl/browser blocked by Vercel SSO Protection (as before); verified via deployment file listing (new files present in bundle) + local build/render. Production `dpl_5qfUasfwLt7hPQ97n158JhoQGrSp` READY, then `dpl_GWSvapYhN8YBFDrsKJZ1TGE3N5fM` READY (footer/docs GitHub link removal). Verified live on spiralid.com: /api/health 200 healthy; /api/verify/@demo + /demo 200 score 92; home full rule, zero "no exceptions"; Pricing zero removed claims; /transparency seal rule + honest open-source card; /status SSR with live health + 100% uptime (1 sample so far, honest); sitemap explorer + 16 lastmod; robots /auth/; security.txt legal@; /@demo 92; /explorer 200; drain 401 without secret; ZK live 8/8.
- Rollback `dpl_GGuoCr1VMJTzcdwavyobUaCWKU1n` preserved, never touched. No money spent; no external accounts created; no ZK ceremony; no production data deleted.
- Still pending for Dev / later phase (unchanged from task): MPC ceremony or PLONK migration; independent audit / bug bounty; support@/security@ mailbox (no MX — needs a mail provider); first real Stripe purchase; passkey test on a real device; Discord social-path test on a real server; full pt/es i18n; Solana live; SESSION_SECRET/KMS separation + legacy-secret removal (2027 dates); Discord/social ID hashing migration (plan only); admin panel/RBAC; infra cost + real user/verification/community numbers (no DB access).

## API score scale migration 0–1 → 0–100 (2026-12-27 ~03:42 -03)
- Breaking change approved by Dev: the public API (`GET /api/verify/*`) now returns scores 0–100 (whole points) on every branch — live wallet, real pass, social pass (0–40), demo (92). The inverted confusion is gone: real wallets used to answer 0–1 (e.g. 0.73) while the demo answered 92.
- Route (`app/api/verify/[id]/route.ts`): all three branches convert at the public boundary with `scoreToPct()`; stored score stays 0–1 in the DB and `lib/score.ts` internals, `scoreBand` thresholds and the Discord grant logic are untouched.
- Consumers updated: `ExplorerLookup` renders `Math.round(pass.score)` (no more dual-scale branch); `DevTabs` demo response 92; `app/docs/page.tsx` examples 92 + "Humanity score from 0 to 100" + seal "score 50+"; `DEVELOPER-API.md` (score 0–100 whole number, social at most 40); SDK `0.1.0 → 0.2.0` (`sdk/types.ts` scale docs, `sdk/client.ts` social cap 40, `sdk/README.md` breaking-change note, `sdk/examples/basic.ts` no longer scales `* 100`). Home page had no 0–1 score example — unchanged.
- Tests: `test-verify-api-fixes.ts` now asserts the stubbed 0.87 internal score comes back as 87, plus a new scale-parity section (wallet 87 and demo 92 both whole numbers 0–100); `test-sdk.ts` stub 0.92 → 92; stale "real passes still answer 0–1" comment removed from `test-verify-api.ts`. Results: typecheck clean, build exit 0, test-verify-api-fixes 14/14, test-verify-api 21/21, test-sdk 15/15, test-explorer 6/6.
- Preview `dpl_HgonBFKHA9qGG6uQrLqd7BCVmomm` (https://code-bz799jjbp-dev-res.vercel.app), READY. Verified via authenticated Vercel fetch: /api/verify/demo 200 score 92; /api/verify/0x79c1c88ad1b22d0745929865402fedf78b9dd12b 200 score 0; /api/verify/@demo 200 score 92.
- Production `dpl_31kzUNGSJ6VzT6AeTr1ahPP2jNXZ`, READY, target production, aliases incl. www.spiralid.com. Verified live: /api/health 200 healthy (DB 2 ms, rpc up, rateLimit up); /api/verify/demo 200 score 92; /api/verify/@demo 200 score 92; /api/verify/0x79c1c88ad1b22d0745929865402fedf78b9dd12b 200 score 0 (integer); home 200 with tagline; /docs 3× "score": 92, "from 0 to 100", zero 0.92; /explorer 200.
- Rollback `dpl_GGuoCr1VMJTzcdwavyobUaCWKU1n` preserved, never touched. No money spent; no external accounts; SPIRXA untouched.
- Still 0–1 by design (not public surface, left deliberately): the stored score in the DB stays 0–1; authenticated owner-only routes `/api/auth/session` and `/api/pass/recheck` return the stored score verbatim and the dashboard converts locally (`Math.round(score * 100)`, `scoreBandIndex` on 0–1) — changing them would rework the dashboard's stored-score contract (ScoreRing, ZK band) for no user-visible gain. The credential endpoint exposes no raw score (JWT carries only `scoreBand` + `sealThreshold`); Discord link returns social points with explicit `scoreMax: 40`, never 0–1; Discord interactions passes the score only internally to the Shield shadow evaluator.

## Admin panel — owner-only /admin (2026-12-27, LOCAL ONLY, audit item 31 🔴 → done in code)
- Audit item 31 closed in code, not deployed: no admin surface existed before (no app/admin, no admin API routes, no owner role). LOCAL ONLY — nothing pushed to Vercel, no env var changed in Vercel, production untouched, SPIRXA untouched, no money spent, no data deleted.
- Protection first (`lib/admin.ts`): single-identity allowlist via env var `SPIRALID_ADMIN_IDENTITY_ID` (added empty to `.env.example` with a comment). `requireAdmin()` reads the session via `getSession()` and passes only when `session.identityId` equals the allowlisted id; unset var = nobody passes (fail closed); wallet-only sessions carry no identityId and never pass. Every /admin page and every /api/admin/* route calls it server-side; denial is always 404 (pages via `notFound()`, API via `adminNotFoundResponse()`), never 403 — the panel does not reveal it exists. No identity id, wallet address or email is hardcoded anywhere.
- Setup for Dev: set `SPIRALID_ADMIN_IDENTITY_ID` to his identity id in the environment the app runs in; he finds it while signed in via `GET /api/auth/session` (`identityId` field). Same instructions are in the panel itself (Setup card on /admin).
- Guild plans (`app/api/admin/guild-plan`, `lib/plans.ts listGuildPlans()`): list from `v2_guild_plans`, assign/change with the same semantics as `bun scripts/set-guild-plan.ts <guildId> <plan> [endsAt]` (plan validated against `isPlanId`; campaign requires endsAt via `setGuildPlan`).
- API keys (`app/api/admin/api-keys`, `lib/api-keys.ts listAllApiKeys()` + admin-only `revokeApiKeyById()`): list all issued keys (id/prefix/label/plan-less, created, uses, last used, revoked — never a full key), issue via the existing `createApiKey` (same `spiral_live_` format + HMAC-SHA256 hash storage; full key shown exactly once on creation), revoke (immediate). Keys are owned by a wallet address, so issuing needs a wallet-linked admin session. The 10-active-keys-per-address limit still applies.
- Usage (`app/api/admin/usage`, `lib/admin.ts getUsageCounts()`): read-only counts — users, identities, passes, verifications, Discord grants, guild plans, Stripe orders. Counts only, no row contents, no PII on screen.
- UI (`app/admin/page.tsx`, `components/AdminClient.tsx`): existing design system (black, lime #bef264, `.page`/`.card`/`.btn`/`.table-wrap` classes, no new colours, no redesign); English like the rest of the admin surface, not added to the i18n dictionaries; i18n files untouched. One additive `select` rule in `app/globals.css` matching the existing input style (no global select rule existed).
- Tests: `bun scripts/test-admin-auth.ts` (spins up a local `next dev` on 127.0.0.1:3199 with a throwaway SESSION_SECRET, blanked DATABASE_URL, mints real session tokens) — 7/7 PASS: no session → 404 (page + 2 API routes), other identity → 404, allowlisted identity → 200 page / 503 usage (gate passed, no DB in test). Extra manual check: bad plan → 400, valid plan/key writes → 503 (no DB locally), admin page HTML contains all four sections. `bun run typecheck` clean; `bun run build` exit 0.
- Deliberately left out: no deploy (needs Dev's call + `SPIRALID_ADMIN_IDENTITY_ID` set in Vercel first); no RBAC/roles beyond the single owner identity; no audit log of admin actions; no per-key plan column (keys carry no plan in storage — the 600 req/min limit is the platform tier in practice, see lib/api-keys.ts); no guild-plan delete (set it back to `free`); no usage history/graphs (counts only); no admin access to row contents or PII.
- Still pending for Dev: set `SPIRALID_ADMIN_IDENTITY_ID` in Vercel (Production + Preview) and approve a deploy before /admin exists anywhere but local.

## "Faça tudo" batch — i18n pt-BR/es + admin panel + Discord/social id hashing + decision memos (2026-12-27 ~05:50 -03)
- Batch contents (built and tested locally by prior agents): (1) i18n pt-BR + es — locale URL prefixes /pt-BR/* and /es/* via proxy.ts rewrites, dictionaries in lib/i18n/* (767 strings), LanguageSwitcher, hreflang; English unprefixed URLs unchanged. (2) Minimal admin panel /admin + /api/admin/* gated by SPIRALID_ADMIN_IDENTITY_ID (fail closed — nobody passes when unset; non-admins get 404); env var NOT set, panel ships gated-off. (3) Discord/social ID hashing — hash-for-lookup + AES-256-GCM encrypted-at-rest ids (lib/crypto.ts discordDbHash, lib/db.ts additive columns); code dual-reads legacy rows (hash = $1 OR plain = $1 AND hash IS NULL), safe to deploy WITHOUT any migration; scripts/migrate-hash-discord-ids.ts NOT run against production. (4) Decision memos (docs only): docs/decision-mpc-vs-plonk.md, docs/decision-solana.md, docs/plan-hash-discord-ids.md. Bounty/audit package files stayed in ~/workspace/your_files/ (not the repo).
- B6 fix first: scripts/test-basic-verification.ts B6 failed because components/VerifyFlow.tsx no longer contains the literal "Basic Verified" — the i18n build moved the copy into lib/i18n/en.ts. B6 now asserts on the RESOLVED dictionary copy (stronger, not weaker): for en/pt-BR/es it checks verifyFlow.basicTitle, humanCheckTextB, passedTextB, verifyWithoutWallet.textB, the trust scorePoints entry and docs.basicNote/basicCredentialStrong/basicCredentialTextD all name "Basic Verified" and carry the locale disclaimer ("not/never the Verified Human seal" / "não/nunca o selo Verified Human" / "no es/nunca el sello Verified Human"), plus source seams proving each surface renders those keys, plus the conflation guard extended over every dictionary string. Result: 18 passed, 0 failed, 4 DB skipped without a DB; with a local throwaway DB 22/22 (all DB tests pass, incl. guild-config hash test).
- Quality gate: bun run typecheck clean; bun run build exit 0 (/admin + /api/admin/* in the route list); test-i18n-coverage 767 strings pt-BR/es complete; test-admin-auth all checks passed; test-hash-migration 85/0 against throwaway local Postgres spiral_hash_test (legacy rows resolve, encrypt/decrypt round-trip, deploy-gap adoption, rollback + redo); test-discord 99/0; test-stripe 71/0; test-social 76/0 (82/0 with DB integration).
- Deploy-script fix: the first preview deploy failed with E2BIG ("Argument list too long") — ROADMAP-PROGRESS.md had grown to 101,561 bytes, so its base64 upload arg (135,564 bytes) exceeds Linux MAX_ARG_STRLEN (131,072). Fix: scripts/deploy-vercel.py now excludes ROADMAP-PROGRESS.md from uploads (local progress log, never read by the site — same rationale as the existing AGENTS.md exclusion). No other changed file is near the limit.
- Production verification caught a real bug: the first production deploy (dpl_DZukSqNBf1KLxqryYAejZc8VVYdZ) served /pt-BR/*, /es/* and /en/* as 404 on www.spiralid.com while the preview served them fine. Cause: proxy.ts guarded locale prefixes with `!subdomain`, but on www the subdomain parses as "www" (truthy), so the rewrite/redirect never ran. Fix in proxy.ts: `isLocaleHost = !subdomain || subdomain === "www"` (comment records the incident). Typecheck/build/i18n re-run green after the fix; full redeploy cycle repeated.
- Preview 1 dpl_B2i2k6AVCkBaaoRPavfiaKBcQum2 (https://code-f7ymmyb99-dev-res.vercel.app), READY. Verified via authenticated Vercel fetch (anonymous curl is SSO-blocked): /api/health 200 healthy (database/rpc/rateLimit up); / 200; /pricing 200; /pt-BR/pricing 200 lang="pt-BR" + Portuguese copy; /es/pricing 200 + Spanish copy; /en/pricing followed 308 to /pricing (x-matched-path /pricing, canonical /pricing); /verify 200; /pt-BR/verify 200; /docs 200; /@demo 200 with 92; /api/verify/demo 200 score 92; /api/verify/@demo 200; /admin 404 without a session (fail-closed gate); /api/discord/status 200 configured:true. Build events clean; no runtime errors on the deployment (the 2 older error groups predate it).
- Production 1 dpl_DZukSqNBf1KLxqryYAejZc8VVYdZ — superseded by production 2 below (locale 404 bug, fixed, never left in place as the final state).
- Preview 2 dpl_9WoXjC3CGEXctLyuDXZokfTR57iF (https://code-47x5ru47t-dev-res.vercel.app), READY. Same 14 checks, all pass via authenticated fetch.
- Production 2 dpl_5HR1oYG3m33AGDRkbRfNQ5da4Vx8, READY, target production, aliases incl. www.spiralid.com. Verified live on https://www.spiralid.com (anonymous curl, raw statuses): /api/health 200 healthy; / 200; /pricing 200; /pt-BR/pricing 200 lang="pt-BR" + Portuguese copy; /es/pricing 200 + Spanish copy; /en/pricing 308 → https://www.spiralid.com/pricing; /verify 200; /pt-BR/verify 200; /docs 200; /@demo 200 with 92; /api/verify/demo 200 score 92; /api/verify/@demo 200; /admin 404 without a session; /api/discord/status 200 configured:true; /transparency 200; /status 200. No runtime logs/errors on the new production deployment.
- Rollback dpl_GGuoCr1VMJTzcdwavyobUaCWKU1n preserved (still READY), never touched. No money spent; no purchases; no ZK ceremony; no production hashing migration; SPIRXA untouched; no production data deleted.
- GitHub sync NOT DONE — the push-files approval expired (approval_expired, connector-attempt-d2cf2029831c0a9c1e8dd85cda0a76b15653f895631f9471fbf0ef3c9ae90398) and the action was not performed; remote head verified still 88fc8831 ("API score scale 0-1 to 0-100"). Ready to re-run on Dev's approval: manifest /tmp/spiral-push-paths (316 text files, 3.6 MB; binaries excluded — circuits/build/*, public/*.png, public/zk/* wasm/zkey/chunks — remote copies stay in place), branch main, repo Stelares/Spiral-PS. Sync-base verified before the attempt: new batch files absent remotely @ 88fc8831 (lib/i18n/en.ts, app/admin/page.tsx, docs/decision-mpc-vs-plonk.md); modified files differ remotely (proxy.ts, lib/db.ts, lib/crypto.ts, test-basic-verification.ts, deploy-vercel.py); an unchanged file identical (app/api/verify/[id]/route.ts). The sync record ~/workspace/spiral-id-v2.muse-github-snapshot-sync.json was NOT advanced (correct — failed writes never advance it).
- Still pending for Dev: (1) approve the GitHub push re-run (repo is behind production until then); (2) set SPIRALID_ADMIN_IDENTITY_ID in Vercel (Production + Preview) to his identity id (from GET /api/auth/session while signed in) before /admin can be used — the panel is live but gated-off; (3) production hashing cutover (docs/plan-hash-discord-ids.md) needs his go-ahead — code runs dual-read on legacy rows meanwhile, no migration run.
