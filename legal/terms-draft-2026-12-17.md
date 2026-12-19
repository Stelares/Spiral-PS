# Spiral ID — Terms of Service (REVISED DRAFT, 2026-12-17)

> **DRAFT — NOT LEGAL ADVICE. Internal revision prepared for a lawyer
> to validate before publication. Do NOT publish as-is.**
> Changes vs the 2026-12-15 version are marked [REVISED] in the review
> document `LEGAL-REVIEW-2026-12-17.md`. Placeholders in [BRACKETS]
> need a decision by Dev / the lawyer.

By using Spiral ID — the website, Spiral Pass, public API, Discord bot
and zero-knowledge proofs — you agree to these terms and to our Privacy
Policy. If you do not agree, do not use the service. Questions:
legal@spiralid.com. The service is operated by **[LEGAL NAME / CNPJ —
TO CONFIRM]** ("Spiral ID", "we", "us").

## 1. Eligibility

You must be at least 18 years old and legally able to agree to these
terms. If you use Spiral ID or its API for an organization, you confirm
you are authorized to bind that organization. You are responsible for
complying with the laws that apply to you.

## 2. The service

Spiral ID is a proof-of-humanity signal. You connect a wallet and sign
a free message to prove you control it — no documents, no biometrics,
no password, and no transaction or token approval. We compute a humanity
score (0–100) on our server from the wallet's public on-chain activity
across several networks; a score of 50 or above earns the Verified
Human seal, which you can share through a Spiral Pass at
`spiralid.com/@handle` or a short `spiralid.com/p/<code>` link, or
prove in zero knowledge with a ZK proof (see §3). We never take custody
of your funds or keys. [REVISED: ZK proofs added to the service
definition.]

## 3. What the score is — and is not

The score is an activity signal, not a guarantee. It does not prove
legal identity, uniqueness, intent or trustworthiness. Activity can be
farmed or a wallet with history can change hands, so the seal raises
the cost of fake humanity rather than eliminating it. Scores,
thresholds and methodology can change as we improve the system, and
your score can go up or down as activity and network data change.
Communities and platforms decide for themselves how to use the signal.

**Zero-knowledge proofs:** a ZK proof shows that a registered
commitment meets a score threshold for one audience, without revealing
the wallet, the exact score or the secret behind the commitment. The
proof relies on a Groth16 trusted setup performed as a local ceremony
(see our Trust page); the server remains the score oracle that
registers commitments. A ZK proof is not a guarantee of uniqueness:
one person with several wallets can hold several commitments.
[REVISED: the old "it is not a zero-knowledge proof by itself" is
outdated now that real ZK exists — the honest statement moves here.]

## 4. Your responsibilities

- Only verify wallets you control, and keep your wallet, keys and
  devices secure. We never ask for your seed phrase or private key.
- You are responsible for activity under your wallet, pass, API keys
  and ZK commitments. Keep your ZK secret safe: anyone holding it can
  prove with your commitment until it expires.
- Keep your pass visibility and handle settings as you intend them; a
  public pass is visible to anyone with the link.

## 5. Acceptable use

You must not:

- use bots, scripts or automation to create passes, farm scores or
  simulate human activity;
- operate multiple wallets or passes to evade one-person limits, bans,
  rate limits or eligibility rules, or to claim rewards meant for
  distinct people (Sybil abuse);
- buy, sell, rent or transfer a wallet, pass, handle, seal or ZK
  commitment to misrepresent who is behind it;
- impersonate another person or organization, or use a handle that
  infringes trademarks or misleads others;
- scrape, enumerate or probe passes, handles, short codes,
  commitments or nullifiers, or try to access private passes or other
  users' data;
- interfere with, overload or attack the service, bypass rate limits
  or security controls, or use Spiral ID to break the law or
  facilitate fraud.

If you find a security vulnerability, please report it to
privacy@spiralid.com instead of exploiting it. [REVISED: coordinated
disclosure; the bug-bounty program, once launched, will define
rewards — see SECURITY-AUDIT-SCOPE.md.]

## 6. Spiral Pass and handles

Your pass is private until you make it public, and you can make it
private or remove your handle at any time from your dashboard.
Handles are first-come and may be reclaimed if they impersonate
others, infringe rights, are reserved, or violate these terms. A pass
is a signal about a wallet's activity, not an identity document, and
must not be presented as one.

## 7. API and API keys

- The public verification API lets communities and platforms check a
  public pass or a wallet's score. Private passes return "not found".
- Rate limits apply: currently 60 requests/minute per IP without a
  key, and 600 requests/minute per key and per IP with a valid key.
  We may change limits to protect the service.
- API keys are shown in full once, stored by us only as hashes, and
  are your responsibility: keep them secret, do not share or embed
  them in public code, and revoke any key you suspect is exposed.
  Activity using your key is treated as yours. Up to 10 active keys
  per wallet.
- Do not use the API to build profiles of individuals beyond the
  verification state it returns, to enumerate passes or wallets at
  scale, or to resell raw API access. Cache respectfully and honor
  rate-limit responses.

## 8. Paid plans, payments and refunds

[REVISED: this section is new — paid plans existed without any
payment terms.]

- Plans: Free ($0), Community ($9/month), Campaign ($29 per
  campaign), Platform ($49/month), as described on /pricing. Prices
  are in US dollars; payment is by card through Stripe. Pix is only
  available for BRL pricing, which we do not currently offer.
- Subscriptions renew automatically until cancelled; cancelling stops
  the next renewal and the plan stays active until the end of the
  paid period. Campaign plans end on their expiry date.
- **Refunds:** if you are a consumer buying at distance (including
  in Brazil), you may cancel within 7 days of purchase for a full
  refund, as the law requires — contact legal@spiralid.com with the
  Stripe session id / e-mail used at checkout. Outside that window,
  refunds are discretionary unless the service was not delivered.
  Chargebacks for delivered service may lead to suspension.
- Taxes: prices exclude taxes unless stated at checkout; you are
  responsible for taxes that apply to you where the law puts them on
  the buyer.
- If payment fails, we may downgrade the plan to Free at the end of
  the paid period.

## 9. Third-party services and networks

Spiral ID depends on your wallet provider, public blockchain networks
and RPC endpoints, payment processing (Stripe), community platforms
(Discord) and infrastructure providers. We do not control them; their
data can be delayed, incomplete or unavailable, and their own terms
apply to your use of them. On-chain transactions you make elsewhere
are your responsibility and are irreversible.

## 10. Ownership

Spiral ID, its name, logo, seal, website and software belong to Spiral
ID or its licensors. These terms give you a limited, non-exclusive,
revocable right to use the service and to display your own Spiral Pass
and badge truthfully. Your wallet and on-chain activity remain yours.
If you send us feedback, we may use it to improve the service without
owing you anything.

## 11. Suspension and termination

We may suspend or terminate access, revoke API keys, reclaim handles,
revoke ZK commitments or make a pass private if you violate these
terms, abuse the service, or create risk for Spiral ID or others —
immediately where needed to stop ongoing abuse. You may stop using
Spiral ID at any time, make your pass private, revoke your keys, and
request deletion of your data as described in the Privacy Policy.
Sections that by nature should survive termination (ownership,
liability, and these sentences) do so.

## 12. Availability and disclaimers

The service is provided "as is" and "as available", without warranties
of any kind. We do not promise that the service will be uninterrupted
or error-free, that any score is accurate or complete, or that any
community will accept a Spiral Pass or a ZK proof. We may change,
suspend or discontinue features, including score methodology and API
behavior, while keeping the published API contract as stable as we
reasonably can.

## 13. Limitation of liability

To the maximum extent permitted by law, Spiral ID is not liable for
indirect, incidental or consequential damages, lost profits, lost
rewards or airdrops, or losses from decisions you or third parties
make based on a score, seal or ZK proof, from wallet or key compromise
on your side, or from third-party networks and services. Nothing in
these terms limits liability that cannot be limited by law, or rights
you have under applicable consumer or data-protection law.
**[TO CONFIRM: an aggregate liability cap (e.g. amounts paid in the
last 12 months) is standard and should be set by the lawyer; it is
deliberately left open here rather than invented.]**

## 14. Governing law and disputes

**[TO CONFIRM — this section is intentionally blank for the lawyer.
Likely candidates: laws of Brazil, courts of Imperatriz/MA, given the
operator's base — but jurisdiction affects consumer rights and must
be chosen deliberately, not guessed.]**

## 15. Changes to these terms

We may update these terms as the service evolves. The updated version
will be posted here with a new date, and material changes will be
highlighted here. [REVISED: for material changes we will also notify
you — mechanism to confirm, as in the Privacy Policy.] Continued use
after a change takes effect means you accept the updated terms; if you
do not accept them, stop using the service.

## 16. Contact

Legal questions about these terms: legal@spiralid.com. Privacy
questions and data requests: privacy@spiralid.com.
