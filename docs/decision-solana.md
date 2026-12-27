# Decision memo: Solana RPC for live scoring

**Date:** 2026-12-27 · **Status:** decision record — research only. No account
created, no key issued, no code changed, nothing live.
**Decides:** `lib/adapters/solana.ts` (skeleton, `live: false`, 0 points) and the
open question in `lib/score.ts:243` — Solana is deliberately not registered
in the scoring registry.
**Sources:** official pricing/docs pages only, read 2026-12-27 (URLs in §5).
No third-party roundup was used as a source for any number below; where a
figure could only be confirmed on the vendor's own page, the page is named.

## Recommendation: go live — via Alchemy, shadow first

**Do not remove Solana from the roadmap. Bring it live on Alchemy, in
shadow mode first, then live with a low cap.** Alchemy is already the
production history provider for the EVM chains (`lib/history/alchemy.ts`,
chosen 2026-12-26), so this adds no new vendor, no new account, no new
key-management surface, and no monthly fee. The free tier covers roughly
**333,000 full Solana checks a month** at the call budget in §2, and the
pay-as-you-go cliff is **$0.50 per 1M compute units with a $0 monthly base
fee** — about **$45 per 1M checks** beyond the free tier. At today's scale
(Stripe livemode: 0 customers, 0 charges — audit 2026-12-26 §6.1) the cost
is **$0/month**, and it stays $0 until volume grows ~100×.

Helius is the documented fallback: its history calls are far cheaper per
call (1 credit vs 40 CU for `getSignaturesForAddress`), and it is the only
option with a purpose-built first-funder lookup if the Sybil-cluster work
ever needs one. QuickNode and Chainstack are not recommended (see §3).

### What "live" still needs (Dev decisions, not taken here)

1. **Cap/scale calibration.** Suggested starting cap **18** (same as
   Arbitrum/Optimism), so Solana alone can never reach the 50-point seal
   bar — mirroring the existing rule that no single non-Ethereum chain
   reaches the seal alone. Final number is Dev's call.
2. **Wallet-age rule.** Solana has no nonce; wallet age comes from the
   oldest signature's `blockTime`. The 90-day seal rule needs the same
   treatment as EVM wallet age, or Solana must not count toward the age
   leg until that is specified.
3. **Shadow first.** Wire the adapter behind the same `HistoryProvider`
   pattern as Alchemy EVM, log observations only (`solanaShadowObservation`
   already exists for this), and compare shadow scores against EVM scores
   before any point counts live — the same discipline as the Alchemy
   shadow rollout of 2026-12-26.
4. **Privacy disclosure.** As with Alchemy EVM (audit §2.4), the address
   and its counterparties go to a third-party indexer on every check.
   `/trust` and `/privacy` must say so before Solana goes live (audit
   §2.6 item 7 covers the EVM case; Solana extends it).

## 1. What Solana scoring needs from an RPC

Solana has no nonce, so the EVM signal (nonce + balance) does not
translate. The minimal signal per address check is three calls:

| Call | Purpose | Cost driver |
|---|---|---|
| `getAccountInfo` (or `getBalance`) | Address exists, has balance | cheapest call |
| `getSignaturesForAddress` (1 page, up to 1,000 sigs) | Transaction count + newest/oldest signature | history call |
| `getTransaction` / `getBlockTime` on the oldest signature | Wallet age (first activity) | history call |

First-funder data (who funded the wallet — the missing input for the
Sybil-cluster detector, audit §1.3) needs either parsing the oldest
transaction's instructions or a purpose-built transfers API. Only Helius
offers that as a product (`getTransfersByAddress`, Wallet API "Funding
Source"); on Alchemy it would be hand-rolled from `getTransaction`.

## 2. Cost model (per-check budget: 3 calls)

| Provider | Cost per full check | Checks/month on the free tier | Cost at 1M checks/month |
|---|---|---|---|
| Helius Free | 3 credits | ~333,000 | $0 (hard stop at 1M credits; no overage on Free) |
| Alchemy Free | 90 CU (10 + 40 + 40) | ~333,000 | $0 on Free; PAYG ≈ $45 per 1M checks beyond it |
| QuickNode trial | 90 credits (30 × 3) | ~111,000, **one month only** | Trial ends → Build $49/mo covers ~889,000 checks; overage ≈ $56 per 1M beyond |
| Chainstack Developer | 3 RU (1 RU/call) | ~1,000,000 quota-wise, but capped at 5 req/s on Solana mainnet and **no archive data** on Free | $0 on Free; Growth $49/mo, 20M RU |
| Solana public RPC | $0 | No quota, but per-IP limits (100 req/10 s, 40/10 s per method) and **not for production** per Solana docs | $0, unsuitable for production |

Notes: skipping the oldest-transaction fetch (balance + signatures only)
halves the Alchemy cost to 50 CU/check (~600,000 free checks/month).
Helius `getTransactionsForAddress` (10+ credits) and Alchemy's
`getTransactionsForAddress` (100 CU) are **not** in this budget — the
design above deliberately uses the cheaper signature-list call plus one
targeted transaction fetch.

## 3. Options

### Alchemy — RECOMMENDED

- **Free tier (official pricing page):** $0/month, **30M compute units
  (CU)/month**, 300 CU/s (~15 req/s), 5 apps, 5 webhooks, full archive
  data. No Debug/Trace APIs, no SLA.
- **History:** yes, full archive on Free. Per the official CU table:
  `getAccountInfo`/`getBalance` 10 CU, `getSignaturesForAddress` /
  `getTransaction` / `getBlock` 40 CU, `getTransactionsForAddress` 100 CU,
  DAS `getAsset` 80 CU.
- **Card required:** the pricing page states no card requirement for the
  Free tier (signup is email/SSO; "you'll immediately have access to 30M
  free Compute Units per month"). Pay As You Go bills a card monthly.
- **Price cliff:** none in the monthly-fee sense. PAYG is $0.50/1M CU
  for the first 300M CU/month, then $0.45/1M CU, with a $0 base fee.
  Throughput above the included 300 RPS (10,000 CU/s) is $160/month per
  additional 5,000 CU/s block — far above Spiral ID's needs.
- **Why it wins:** already integrated and already trusted with EVM
  history; one vendor for all history reads; the free tier is the largest
  of any option in absolute checks; the cliff is usage-priced, not a
  forced $49/month subscription.
- **Verify before upgrading:** secondary sources report that upgrading
  from Free to PAYG removes the free 30M CU allowance (billing starts
  from zero). This is **not** stated on the official pricing page —
  confirm in the dashboard before any upgrade.

### Helius — FALLBACK, best per-call history price

- **Free tier (official docs):** $0/month, **1M credits/month**, 10 RPC
  req/s, 2 DAS/Enhanced req/s, 1 `sendTransaction`/s, 5 webhooks,
  community support. "Free tier: 1M credits/month, no card required"
  (official docs).
- **History:** yes, and the cheapest per call. Per the official credits
  page: `getSignaturesForAddress` **1 credit**, `getBlock` /
  `getTransaction` 1 credit, `getTransactionsForAddress` 10+ credits
  (10 per 100 full transactions; signatures-only 10 flat),
  `getTransfersByAddress` 10 credits, Parsed Events 10 credits/req,
  Wallet API 100 credits/req (incl. "Wallet Funding Source" and
  "Wallet History").
- **Card required:** no, for the Free tier (official docs).
- **Price cliff:** Free has no autoscaling and no extra credits — a hard
  stop at 1M credits. Paid starts at Developer **$49/month** (10M
  credits, 50 req/s); extra credits $5/1M on paid plans. Two gates
  matter: `getTransfersByAddress` is **Developer plan and above only**
  (Free gets an error), and the Wallet API's funding-source lookup would
  cost 100 credits per address.
- **Why second:** a second vendor, a second key, a second privacy
  surface — for a gain (cheaper history calls) that does not matter
  until volume exceeds ~333k checks/month. Revisit if first-funder data
  becomes a requirement, or if Alchemy Solana CU burn proves higher
  than modelled.

### QuickNode — NOT RECOMMENDED

- **Free tier (official site):** **one-month free trial only** — $0 for
  one month, 10M API credits, 15 req/s, no card needed. It is not a
  permanent free tier; per QuickNode's own trial terms the account is
  switched off after 30 days unless upgraded.
- **History:** yes, via standard JSON-RPC at a flat rate — Solana is in
  the 30-credit base tier, so `getAccountInfo`, `getTransaction` and
  `getSignaturesForAddress` each cost 30 credits; DAS/advanced methods
  2×, large scans 4× (official docs).
- **Card required:** no, for the trial.
- **Price cliff:** the cliff is the product: after one month the minimum
  to keep running is Build **$49/month** (80M credits, 50 req/s), with
  overage $0.50–$0.62/1M credits. That is $49/month for a chain that
  would cost $0 on Alchemy or Helius at the same volume.
- **Verdict:** fine for a one-month experiment, unusable as the standing
  free tier for a $0-revenue product.

### Chainstack — NOT RECOMMENDED (acceptable free fallback)

- **Free tier (official pricing page):** Developer, $0/month, **3M
  request units (RU)/month**, 1 node, 25 RPS headline — but **5 RPS on
  Solana mainnet**. "The Developer plan includes 3 million request units
  per month and one node, with no credit card required" (official
  pricing FAQ).
- **History:** partial. Standard calls cost 1 RU, archive calls 2 RU —
  but Chainstack's own free-RPC guide states the Developer plan has
  **no archive data**, and `getProgramAccounts` is paid-only
  (not needed for scoring). Old-signature lookups are therefore
  unreliable on the free tier.
- **Card required:** no.
- **Price cliff:** Growth $49/month (20M RU, 50 RPS on Solana mainnet);
  extra usage $20/1M RU on Developer, falling to $5/1M RU on
  Enterprise.
- **Verdict:** the largest headline quota, but the 5 RPS cap and the
  missing archive data make it the weakest history option. Keep as a
  named fallback only.

### Solana public RPC (`api.mainnet-beta.solana.com`) — DEV/TEST ONLY

- **Free tier:** no signup, no key, no quota. Per Solana's own cluster
  docs: 100 requests/10 s per IP, 40 requests/10 s per IP for a single
  method, 40 concurrent connections, 100 MB/30 s.
- **History:** `getSignaturesForAddress` works, but there is no SLA and
  no archive guarantee.
- **Verdict:** Solana's docs say the public endpoints are **not
  intended for production applications**. Use for local development and
  manual checks only — never as the production scoring source.

## 4. Summary table

| Provider | Free tier | History for an address | Card for free | First paid step | Verdict |
|---|---|---|---|---|---|
| **Alchemy** | 30M CU/mo, ~15 req/s, full archive | Yes — `getSignaturesForAddress` 40 CU, `getTransactionsForAddress` 100 CU | Not stated as required | PAYG $0.50/1M CU, $0 base fee | **Use this** |
| **Helius** | 1M credits/mo, 10 req/s | Yes — `getSignaturesForAddress` 1 credit; transfers API paid-only | No | Developer $49/mo, 10M credits | Fallback |
| **QuickNode** | 10M credits, **1 month only** | Yes — flat 30 credits/call | No | Build $49/mo, 80M credits | No — trial only |
| **Chainstack** | 3M RU/mo, 5 req/s on Solana | Partial — no archive data on Free | No | Growth $49/mo, 20M RU | No — weak history |
| **Public RPC** | No quota, per-IP limits | Yes, no SLA/archive guarantee | N/A (no signup) | N/A | Dev/test only |

## 5. Sources (official pages only, read 2026-12-27)

- Helius plans: https://www.helius.dev/docs/billing/plans
  (Free $0/1M credits/10 req/s; Developer $49/10M; Business $499/100M;
  Professional $999/200M; autoscaling Business+ only)
- Helius credits: https://www.helius.dev/docs/billing/credits
  (`getSignaturesForAddress` 1 credit; `getTransactionsForAddress`
  10+; `getTransfersByAddress` 10, Developer+ only; Wallet API 100)
- Helius billing guide: https://www.helius.dev/docs/billing/llms.txt
  ("Free tier: 1M credits/month, no card required")
- Alchemy pricing: https://www.alchemy.com/pricing
  (Free 30M CU/mo, 300 CU/s, 5 apps; PAYG $0.50/1M CU first 300M,
  $0.45 above; $0 base fee; full archive data on Free)
- Alchemy compute-unit costs: https://www.alchemy.com/docs/reference/compute-unit-costs
  (Solana: `getAccountInfo`/`getBalance` 10 CU;
  `getSignaturesForAddress`/`getTransaction`/`getBlock` 40 CU;
  `getTransactionsForAddress` 100 CU)
- QuickNode: https://www.quicknode.com/developers
  (Free trial $0 for one month, 10M credits, 15 req/s, no card;
  Build $49/80M; Accelerate $249/450M; Scale $499/950M)
- QuickNode docs bundle: https://www.quicknode.com/llms-full.txt
  (Solana in the 30-credit base tier; Advanced 2×; Large 4×)
- Chainstack pricing: https://chainstack.com/pricing/
  (Developer free, 3M RU/mo, no credit card required; Growth $49/20M RU)
- Chainstack free-RPC guide: https://chainstack.com/learn/compare/free-solana-rpc/
  (Developer: 5 req/s on Solana mainnet; no archive data)
- Solana public endpoints: Solana cluster docs via
  https://chainstack.com/learn/compare/free-solana-rpc/ and
  Solana's published limits (100 req/10 s per IP; not for production).
  The limits quoted are Solana's own published figures; re-check
  `solana.com/developers/docs` before relying on them.

## 6. What was NOT done

No account was created with any provider, no API key was issued, no
code was changed, no deployment was made. `lib/adapters/solana.ts`
remains `live: false` and Solana still contributes 0 points. The next
step is Dev's decision on §Recommendation items 1–2, then implementation
in shadow mode.

### Shadow implementation (2026-12-27, Phase 8 — this memo's item 3)

Shadow mode is now implemented, still with NO live points and NO
new key/vendor: `lib/adapters/solana.ts` reads Alchemy Solana
(`solana-mainnet.g.alchemy.com/v2/<key>`, same
`SPIRALID_ALCHEMY_API_KEY` as EVM) via `fetchSolanaShadowSignal`
— `getBalance` + `getSignaturesForAddress` (limit 1000), plus
`getTransaction` on the oldest signature only when its `blockTime`
is missing. The adapter stays `live: false`, `cap`/`scale: null`,
is NOT in `chainAdapterRegistry`, and `solanaScoreContribution`
is still 0. `POST /api/auth/verify` accepts an optional
`solanaAddress`; `recordTrustShadow` reads it once (5 s budget,
best-effort) and records ONLY aggregate numbers in
`v2_trust_shadow` (`solana_observed`, `solana_tx_count`,
`solana_age_days`, `solana_shadow_points`) — the address itself is
never stored or logged. `solana_shadow_points` is the what-if at
the suggested cap 18. What is still NOT done: the cap (item 1) is
still Dev's call, the wallet-age rule (item 2) is still
unspecified, `/trust` and `/privacy` do not yet disclose the
Solana indexer (item 4), and the Alchemy Solana path has NOT been
verified against the live Alchemy endpoint (no key locally) —
that check is the deploy-time step in `scripts/test-solana-shadow.ts`.
