# Spiral ID — Internal legal review (2026-12-17)

> **INTERNAL REVIEW ONLY — NOT LEGAL ADVICE, NOT A PROFESSIONAL
> LEGAL REVIEW.** Prepared by an internal review of the live Privacy
> Policy and Terms of Service (both dated 2026-12-15) against Brazil's
> LGPD (Lei 13.709/2018), the EU/UK GDPR, and Brazil's Consumer Code
> (CDC) for paid plans. A qualified lawyer must validate the revised
> drafts before anything is published.
>
> Revised drafts ready for the lawyer:
> `spiral-id-v2-internal-notes/legal/privacy-draft-2026-12-17.md` and
> `spiral-id-v2-internal-notes/legal/terms-draft-2026-12-17.md`. Nothing in those drafts has been
> published to the site; the live pages are still the 2026-12-15
> versions.

## Method

Read the live `/privacy` and `/terms` in full; checked each statement
against the actual product (tables in `lib/db.ts`, Stripe orders,
Discord link tables, ZK commitment/nullifier tables, session/cookie
handling in `lib/session.ts`, API-key hashing in `lib/api-keys.ts`).
Gaps are things the product does but the text does not disclose, or
things the law requires that the text does not provide.

## Findings

### High — data collected but not disclosed

| # | Gap | Law | Fix in draft |
|---|---|---|---|
| L1 | Payment data not mentioned: `v2_stripe_orders` stores customer e-mail + Stripe session/subscription ids | LGPD art. 6, I (purpose) / art. 9; GDPR art. 13 | Privacy draft: payment row in the data table; card data only with Stripe |
| L2 | Discord data not mentioned: Discord user id, guild id, grants, hashed link codes | LGPD art. 9; GDPR art. 13 | Privacy draft: Discord row in the data table |
| L3 | ZK data not mentioned: Poseidon commitments + per-audience nullifiers (hashed) | LGPD art. 9; GDPR art. 13 | Privacy draft: ZK row; Terms §2–3 describe ZK proofs |
| L4 | No sub-processor list (Vercel, Postgres provider, Upstash, Stripe, Discord, public RPCs) | LGPD art. 39; GDPR art. 28 | Privacy draft lists them; provider name for Postgres still [TO CONFIRM] |

### High — controller, DPO, transfers

| # | Gap | Law | Fix in draft |
|---|---|---|---|
| L5 | No controller identity / CNPJ / address anywhere | LGPD art. 9, I; GDPR art. 13(1)(a) | Placeholder [LEGAL NAME / CNPJ — TO CONFIRM]; Stripe account is UPPE STORE LTDA but that has NOT been confirmed as the controller |
| L6 | No encarregado / DPO named (LGPD requires one; GDPR requires one in many cases) | LGPD art. 41; GDPR art. 37 | Placeholder [NAME + ROLE — TO CONFIRM]; privacy@ as the channel meanwhile |
| L7 | "Data may be processed outside your country" with no transfer mechanism | LGPD art. 33; GDPR Chapter V | Placeholder [MECHANISM TO CONFIRM — SCCs / adequacy] |

### Medium — rights, retention, breach

| # | Gap | Law | Fix in draft |
|---|---|---|---|
| L8 | No response deadlines for data-subject requests | LGPD: 15 days (art. 19, §2); GDPR: 1 month (art. 12) | Draft states both deadlines |
| L9 | Retention is vague ("as long as reasonably needed") | LGPD art. 15–16; GDPR art. 5(1)(e) storage limitation | Draft has a per-category retention table; payment/log/backup periods still [TO CONFIRM] |
| L10 | No breach-notification commitment | LGPD art. 48; GDPR art. 33–34 | Draft adds a breach section |
| L11 | No lawful-basis mapping per activity (bases are listed as a group) | LGPD art. 7; GDPR art. 6 | Draft has a basis column per data row |
| L12 | Children: "intended for adults" but no age confirmation at sign-in | LGPD art. 14; GDPR art. 8 | Draft notes the residual gap; an age confirmation at sign-in is recommended, not yet implemented |

### Medium — Terms / consumer

| # | Gap | Law | Fix in draft |
|---|---|---|---|
| L13 | Paid plans exist but there are NO payment terms at all (renewal, cancellation, refunds, taxes) | CDC (Brazil); consumer law generally | Terms draft §8 (new): renewal/cancel, 7-day regret refund (CDC art. 49), discretionary refunds, taxes |
| L14 | No governing law / jurisdiction clause | — | Draft §14 intentionally blank for the lawyer; do NOT guess (likely Brazil/Imperatriz-MA, but the choice affects consumer rights) |
| L15 | No aggregate liability cap (only exclusions) | — | Draft leaves the cap [TO CONFIRM] rather than inventing a number |
| L16 | Terms §3 said "it is not a zero-knowledge proof" — outdated now that real ZK exists | Accuracy | Draft §3 rewritten: score is not ZK by itself; ZK proofs exist with honest limits |
| L17 | "Material changes will be highlighted here" but no notification mechanism | LGPD art. 9, §2 (material changes); GDPR transparency | Draft adds a notification mechanism [TO CONFIRM] |

### Low

| # | Gap | Fix in draft |
|---|---|---|
| L18 | Cookies: tracking cookies not explicitly excluded | Draft states no non-essential tracking cookies |
| L19 | Vulnerability reporting points to privacy@ with no coordinated-disclosure terms | Draft points to the channel; full terms live in SECURITY-AUDIT-SCOPE.md (bug bounty prep) |
| L20 | "Last updated" date will be stale the day the drafts are adopted | Bump the date on adoption; keep a changelog |

## What the drafts do NOT do

- They do not name the controller, DPO, retention periods for
  payments/logs/backups, transfer mechanism, liability cap or
  governing law — those are [TO CONFIRM] placeholders. Inventing them
  would be worse than leaving them blank.
- They are not a substitute for a lawyer reading them against the
  actual corporate structure, tax setup and the Stripe/Discord
  contracts.
- Adopting them requires a decision from Dev on each placeholder,
  then a lawyer's sign-off, then publication (with the date bumped).

## Lawyer checklist (hand this to the lawyer with the drafts)

1. Confirm controller entity + CNPJ + address (L5).
2. Name the encarregado/DPO (L6).
3. Confirm sub-processors + transfer mechanism (L4, L7).
4. Set retention periods for payments, logs, backups (L9).
5. Set the liability cap (L15) and governing law/jurisdiction (L14).
6. Confirm the 7-day refund procedure works with Stripe (L13).
7. Decide on an age confirmation at sign-in (L12).
8. Decide the material-change notification mechanism (L17).
9. Read the ZK sections against ZK-DESIGN.md (commitments, nullifiers,
   local-ceremony caveat) for accuracy.
10. Sign off, then publish with a new "Last updated" date.

## Update 2026-12-19 (Front 6 — docs audit)

- The drafts (`spiral-id-v2-internal-notes/legal/privacy-draft-2026-12-17.md`,
  `spiral-id-v2-internal-notes/legal/terms-draft-2026-12-17.md`) are STILL unpublished and STILL
  need a lawyer — nothing changed on that front.
- L4: the Postgres provider is now confirmed as Neon (publicly trusted
  certificate, no extra CA needed) — the "[TO CONFIRM]" for the provider
  name can be filled as Neon; the sub-processor list still needs the
  lawyer.
- Live `/privacy` and `/terms` are still the 2026-12-15 versions.
