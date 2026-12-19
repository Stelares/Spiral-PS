# Spiral ID

Prove you're human. Spiral ID is proof of humanity for the age of AI — no
documents, no biometrics. Verify once with your wallet, earn the Verified
Human seal, and share your Spiral Pass anywhere:
`spiralid.com/@yourhandle` or the short `spiralid.com/p/<code>`.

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
bun run build
```

## Stack

Next.js (App Router) + React + TypeScript, PostgreSQL (`v2_` tables,
created additively on first use), viem for wallet signatures and on-chain
reads with public RPC fallbacks, signed http-only cookie sessions,
envelope encryption (AES-256-GCM) for sensitive fields, QR codes and an
embeddable SVG badge for the Spiral Pass.

## Key routes

- `/` — home: "Prove you're human.", interactive pass demo
- `/verify` — pick a wallet, sign a message, get your humanity score
- `/dashboard` — sidebar app: Overview, Spiral Pass, Score (per-network
  breakdown + recheck), Developers (API keys), Security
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

- `DESIGN.md` — design references, system and layout rules
- `SECURITY.md` — security model, score engine, API keys, next phase
- `NOTAS-GITHUB.md` — project history and GitHub sync instructions
  (in Portuguese)

Never commit a real `.env` — only `.env.example` with variable names.
