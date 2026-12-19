# Spiral ID — Privacy Policy (REVISED DRAFT, 2026-12-17)

> **DRAFT — NOT LEGAL ADVICE. Internal revision prepared for a lawyer
> to validate before publication. Do NOT publish as-is.**
> Changes vs the 2026-12-15 version are marked [REVISED] in the review
> document `LEGAL-REVIEW-2026-12-17.md`. Placeholders in [BRACKETS]
> need a decision by Dev / the lawyer (controller identity, retention
> periods, governing law).

## Controller and contact

Spiral ID is operated by **[LEGAL NAME / CNPJ — TO CONFIRM: the Stripe
account is registered to UPPE STORE LTDA; confirm whether that entity
is the data controller or whether another entity is]** ("we", "us").
Contact for privacy questions and data-subject requests:
privacy@spiralid.com. Our data protection officer / LGPD encarregado
is **[NAME + ROLE — TO CONFIRM; until named, requests go to
privacy@spiralid.com and are answered by the operator]**.

Spiral ID lets you prove you're human without documents or biometrics.
This policy explains, in plain language, the small amount of data we
do handle, why, and the choices you have.

## What we never collect

- No government documents, passports or ID numbers.
- No biometrics: no fingerprints, facial recognition or iris scans.
- No password, seed phrase or private key — never enter them anywhere
  that claims to be Spiral ID.
- No name, e-mail address or phone number is required to verify or
  hold a Spiral Pass.
- We never take custody of your funds. Signing a sign-in message is
  free and moves nothing.

## What we collect

| Data | Purpose | Legal basis (LGPD / GDPR) |
|---|---|---|
| Wallet address (public on-chain, treated as personal data when linkable to a person) | Prove control of the wallet, compute the score, issue the pass | Contract (service requested) — LGPD art. 7, V; GDPR art. 6(1)(b) |
| Humanity score (0–100) and seal state, from public on-chain activity (tx counts, native-balance presence; Ethereum, Polygon, Base, Arbitrum, Optimism; limited testnet) | The service itself | Contract; legitimate interest in anti-abuse — LGPD art. 7, IX; GDPR art. 6(1)(f) |
| Spiral Pass settings: optional handle, short pass code, visibility (private by default), member-since date | Display / share the pass | Contract; consent for making it public |
| Sign-in data: one-time nonce (encrypted at rest, ~10 min TTL) and session cookie (up to 7 days) | Authentication | Contract; legitimate interest (security) |
| API keys: only a peppered hash, label, usage count, last-used time | Platform integrations | Contract |
| Discord data (only if you use the Discord bot): Discord user id, server id, role-grant records, link codes (hashed, single-use, 15 min) | Grant the Verified Human role | Contract |
| Payment data (only if you buy a plan): e-mail and Stripe session/subscription identifiers stored in our orders table; card data is handled only by Stripe, never by us | Paid plans, plan assignment, support | Contract; legitimate interest (fraud prevention) |
| ZK data (only if you use zero-knowledge proofs): a Poseidon commitment and per-audience nullifiers (hashed), with no wallet, handle or exact score attached | Prove humanity without revealing wallet/score | Contract; consent (you opt in by creating a proof) |
| Technical/security data: server logs and rate-limit records under hashed identifiers (not plain IPs or wallets) | Operate and protect the service | Legitimate interest (security) — LGPD art. 7, IX; GDPR art. 6(1)(f) |
| If you e-mail us: your address and message contents | Answer you | Consent / legitimate interest |

We do not sell personal data. We do not use your data for advertising.

## Cookies

We use a signed, http-only, Secure session cookie to keep you signed
in for up to 7 days. Signing out clears it and revokes that session on
our server. We do not use this cookie for advertising, and we do not
use non-essential tracking cookies. [REVISED: states the absence of
tracking cookies explicitly.]

## What is public, and what is shared

- **Your Spiral Pass is private by default.** Private passes return
  "not found" on the pass page, the API and the badge. If you make
  your pass public, anyone with the link can see your seal, score,
  masked wallet address, handle or short code, and member-since date.
  You can make it private again at any time.
- **Wallet lookups:** because a score is derived from public on-chain
  activity, our public API can return the score and seal state for
  any wallet address someone queries — including a wallet whose pass
  is private. It does not reveal a private pass, handle or
  member-since date.
- **Blockchain endpoints:** to read public activity, we send the
  wallet address being scored to public RPC endpoints for the relevant
  networks. Those operators can see the address queried, as anyone can
  on a block explorer.
- **Infrastructure providers (sub-processors):** hosting (Vercel),
  database (Postgres provider — [NAME TO CONFIRM]), rate limiting
  (Upstash Redis), payments (Stripe), community bot (Discord). They
  process data on our behalf under contracts, only as instructed.
  They may operate in other countries; international transfers rely
  on [MECHANISM TO CONFIRM — e.g. standard contractual clauses /
  adequacy — LGPD art. 33 / GDPR Chapter V].
- **Legal requests:** we may disclose the limited data we hold if
  required by law or a valid legal process, and will notify you
  unless legally prohibited.

## Public blockchain data

On-chain activity is public by nature and outside our control. Anyone
can see transactions linked to a wallet address on a block explorer,
and we cannot delete or change blockchain records. Deleting your
Spiral ID data does not erase your on-chain history, and a score can
always be recomputed from that public activity.

## How long we keep data

| Data | Retention |
|---|---|
| Wallet address, score, pass settings, API key hashes | While your Spiral ID exists, until you delete it or ask us to |
| Nonces | Minutes (expiry ~10 min), then deleted |
| Sessions | Up to 7 days; revoked-session records kept up to 7 days after expiry, then deleted |
| Rate-limit records | Up to 24 hours, then deleted |
| Discord link codes | Until used or expired (15 min) |
| Payment order records | [TO CONFIRM — e.g. 5 years for tax/accounting, or until the plan ends + 1 year] |
| ZK commitments / nullifiers | Commitments up to 30 days; nullifier hashes kept while needed to prevent reuse in an audience |
| Server logs and backups | [TO CONFIRM — e.g. logs 90 days, backups 30 days, then overwritten] |

After the period ends, data is deleted or anonymised in the ordinary
course. [REVISED: concrete per-category periods instead of "as long
as reasonably needed".]

## Your choices and rights

From your dashboard you can make your pass private, change or remove
your handle, revoke API keys and sign out. To request access to,
correction of, or deletion of your Spiral ID data — or to object to or
restrict a use, or withdraw consent where consent was the basis —
e-mail privacy@spiralid.com. So we do not act on someone else's data,
we may ask you to sign a message with your wallet to prove you
control it; we will not ask for documents, your seed phrase or your
private key.

We respond within the timeframe required by the law that applies to
you: up to 15 days under Brazil's LGPD, and within one month under
the EU/UK GDPR (extendable as the law allows, with notice). Laws such
as the LGPD and the GDPR may give you additional rights, including
complaining to your local data protection authority (in Brazil, the
ANPD; in the EU, your national authority). Deletion has limits we
cannot override: public blockchain records, copies of a pass you made
public that others saved, and data we must keep for security or legal
reasons. If you sign in again after deletion, a new Spiral ID record
will be created.

## Data breaches

If a breach is likely to create risk to you, we will notify the
competent authority (e.g. the ANPD and, where GDPR applies, the
relevant supervisory authority) and you, without undue delay and as
the law requires, describing what happened, what data was affected
and what we are doing about it. [REVISED: LGPD art. 48 / GDPR
art. 33–34 were absent.]

## Security

Traffic is encrypted with TLS and HSTS. Sign-in uses a single-use,
short-lived nonce stored with AES-256-GCM envelope encryption, so a
captured signature cannot be replayed. API keys are shown once, stored
only as hashes and revocable immediately. We apply rate limits,
security headers and input validation across the service. No system is
perfectly secure; if you find a vulnerability, please tell us at
privacy@spiralid.com — do not exploit it. [REVISED: points to the
coordinated-disclosure channel once the bug-bounty program launches;
see SECURITY-AUDIT-SCOPE.md.]

## Children

Spiral ID is not directed to children and is intended for adults
(18+, see our Terms). We do not knowingly collect data from children.
If you believe a child has provided us data, contact us and we will
delete it. [REVISED: "knowingly" + no age gate is a residual gap —
an age confirmation at sign-in is recommended; see review doc.]

## Changes

If this policy changes, we will update this page and its date, and
highlight material changes here. For material changes we will also
notify you [MECHANISM TO CONFIRM — e.g. banner on the dashboard /
e-mail where we hold one]. Continued use of Spiral ID after a change
takes effect means you accept the updated policy.
