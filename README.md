# Spiral ID

Prove you're human. Spiral ID is proof of humanity for the age of AI — no
documents, no biometrics. Verify once with your wallet, pass a fresh
human check, and earn the Verified Human seal (score 50+, human check
valid 30 days, wallet active 90+ days — legacy seals verified before
2026-12-18 keep the seal while the score is fresh; see `SECURITY.md`
for the verification bar). Share your Spiral Pass anywhere:
`spiralid.com/@yourhandle` or the short `spiralid.com/p/<code>`.
Wallet-free accounts (Google sign-in or passkey)
can reach Basic Verified — an authenticated account plus a fresh human
check, never the Verified Human seal.

Communities and platforms use the public API (with API keys created in the
dashboard) to keep bots out. The humanity score is computed on the server
from real on-chain activity across Ethereum, Polygon, Base, Arbitrum and
Optimism — testnet activity counts for almost nothing. It is an anti-bot
signal that raises the cost of fake humanity, not an absolute guarantee;
the Trust page says this plainly.

Production: https://www.spiralid.com

## Run locally

```bash
bun install
cp .env.example .env   # fill in values (names only in .env.example)
bun run dev
```

Checks used in this project:

```bash
bun run typecheck
bun run lint
bun run test
bun run build
```

GitHub Actions runs the same typecheck, lint, ZK artifact check,
unit tests, and production build on every pull request
(`.github/workflows/ci.yml`).

## Stack

Next.js (App Router) + React + TypeScript, PostgreSQL (`v2_` tables,
created additively on first use), viem for wallet signatures and on-chain
reads with public RPC fallbacks, signed http-only cookie sessions,
envelope encryption (AES-256-GCM) for sensitive fields, QR codes and an
embeddable SVG badge for the Spiral Pass.

## Key routes

- `/` — home: "Prove you're human.", interactive pass demo
- `/verify` — verify with a wallet (or Google/passkey for Basic
  Verified), pass a human check, get your humanity score
- `/sign-in` — sign in / create an account (wallet, Google, passkey;
  recovery codes); `/auth/sign-in` is the real route
- `/auth/recover` — sign in with a recovery code
- `/auth/confirm` — sign in again before changing sign-in methods
- `/dashboard` — panels app: Overview (seal requirements, what needs
  attention, inline human check), Spiral Pass, Score (per-network
  breakdown + recheck), Developers (API keys, credentials), Security
  (sign-in methods, passkeys, recovery codes, Discord, verification
  history) — sidebar on desktop, fixed bottom tab bar on mobile
- `/pricing` — Free / Community US$9/mo / Growth US$19/mo / Campaign US$29 / Platform
  US$49/mo; humans free, Stripe checkout live
- `/giveaway` — giveaway use-case page (live in production since
  2026-12-18; listed in the sitemap since 2026-12-19, by Dev's decision)
- `/explorer` — public-pass lookup + aggregate counts (live in
  production since 2026-12-18; listed in the sitemap since 2026-12-26)
- `/connect/demo` — Spiral Connect demo (Continue with Google as an
  integrator placeholder + Continue with Spiral ID, real PKCE flow)
- `/p/<code>`, `/@handle` — public Spiral Pass (short link; handle is the
  main link when set). Legacy `/pass/spiral_<hash>` redirects here.
  Demo: `/p/demo`, `/@demo`. Private passes return 404 everywhere.
- `/discord` — Discord bot for communities: `/setup` role + minimum
  score, members `/verify` and get the Verified Human role. One pass
  links to one Discord account. Needs `DISCORD_PUBLIC_KEY`,
  `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID` env vars (see `.env.example`);
  without them the bot honestly reports not-configured.
- `/docs` — integration docs (quick start, API reference, API keys)
- `/trust` — how the score works, privacy and security, stated honestly
- `/about`, `/privacy`, `/terms`
- `GET /api/verify/<code|handle|wallet>` — public verification API.
  With an API key (`Authorization: Bearer spiral_live_...` or
  `x-api-key`): 600 requests/minute. Without: 60/minute. Invalid or
  revoked keys return 401.
- `GET /api/health` — database + RPC status

## Docs in this repo

- `CONTRIBUTING.md` — setup, tests, pull requests, DCO sign-off
- `CODE_OF_CONDUCT.md` — Contributor Covenant 2.1
- `SECURITY.md` — security model, score engine, API keys, next phase
- `TRUST-ENGINE.md` — V1 seal bar and Trust Engine v2 (shadow)
- `SOCIAL-VERIFY.md` — no-wallet Discord verification (Community
  Verified, cap 40, low-value use only)
- `ZK-DESIGN.md` — real Groth16 ZK proofs (live; single-operator
  ceremony caveat stated honestly)
- `docs/SYBIL-RESISTANCE.md` — anti-Sybil mechanism; production
  thresholds are configured privately
- `LICENSING.md` — which paths are BSL 1.1 vs Apache 2.0
- `AUTH-FUNCTIONAL.md` — functional auth (wallet, Google, passkey,
  recovery codes) + Spiral Connect server
- `DEVELOPER-API.md` — public verify API, SDK skeleton, signed-webhook
  design, Explorer
- `PASS-EVOLUTION.md` — Spiral Pass: QR, trust levels, revocation,
  90-day revalidation
- `SPIRAL-CONNECT.md` — Spiral Connect helpers + demo
- `SECURITY-AUDIT-SCOPE.md` — external audit / bug bounty scope
  (prepared, not hired/launched)

Never commit a real `.env` — only `.env.example` with variable names.

## Licensing

See [`LICENSING.md`](LICENSING.md). The application and backend are under
the Business Source License 1.1 (`LICENSE`). The SDK (`sdk/`) and circuits
(`circuits/`) are under the Apache License 2.0.
