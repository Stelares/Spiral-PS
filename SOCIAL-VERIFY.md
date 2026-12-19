# Social verification (no wallet) — Spiral ID

**Status:** implemented in code, **published to production 2026-12-17** (`dpl_cHJ1DVUvJfbfQij1kNxZimici2eW` READY, rollback `dpl_2RxeTzbrUsJBT6jyACM8Qw9rrkd2`). Tests pass locally
(`bun scripts/test-social.ts` 76/76, typecheck/lint/build clean, existing
suites green). Adjusted 2026-12-17 from the study
(`estudo-social-verify-2026-12-17.md`): age 18→12, roles 8→4 counted-only,
seal 30→28, floors 90d/30d→180d/60d, re-verification 90d→30d, velocity
5/3→3/2 per IP + guild wave detection, partial reads lower the score
after a 7-day grace. The code is published; what remains are live
confirmations — see "To publish" below.

## The idea in one paragraph

Most Discord members, especially gamers, have no wallet. The wallet path
stays the strong proof (on-chain history, 0–100, Verified Human seal at
score 50+ plus a fresh human check and a wallet active 90+ days). The social path is a second, weaker, clearly labelled proof for
people who only have a Discord account: at most 40 points, a separate
**Community Verified** seal at 28, and it never counts as `verifiedHuman`
anywhere. A guild must opt in (`/setup social:true`, default off).

## Use policy — what the seal is (not) for

The study priced a sealed social identity at ~US$ 1–11 + months of lead
time. The seal is only economically sound for **low-value use**: channel
access, verified chat, small giveaways worth under ~US$ 10 per account.
**Never** for airdrops, votes with value, paid campaigns, or token
whitelists — those need the wallet proof (Verified Human: score 50+ plus a fresh human check and a wallet active 90+ days). Admins
enabling social accept the weaker seal, labelled as such.

## What counts — only what Discord itself can prove

Every scored signal is read server-side from Discord's own data. Nothing
is taken from anything the user types.

| Signal | Source | Max | Why it counts |
|---|---|---|---|
| Discord account age | Snowflake id (creation time baked in, cannot be backdated) | 12 | Ageing an account takes real time — but aged accounts cost US$ 0.69–11 on the open market, so the weight is deliberately low |
| Guild membership age | `joined_at`, bot REST `GET /guilds/{id}/members/{user}` | 12 | Cannot fake having joined months ago; the only signal with a time cost specific to that server |
| Guild roles (counted only) | `roles` on the member object, filtered to non-managed roles excluding the guild's Verified Human role | 4 | Activity proxy: roles are granted by humans/other bots for participation. Capped at 4 because Discord has no "auto-assignable" flag — a reaction role handed to everyone looks identical to an earned role |
| Server boosting | `premium_since` on the member object | 3 | Recurring paid commitment; small weight, money alone proves little |

**The seal is a gate, not just a sum:** ≥ 28 points **and** points from at
least 3 independent groups **and** account ≥ 180 days old **and** guild
membership ≥ 60 days. Consequences, all tested:

- An aged account alone scores at most 12 — it cannot seal.
- Aged account + long guild membership = 24 points but only 2 groups —
  still does not seal.
- A fresh account scores at most 19 even with every other signal maxed,
  and fails the 180-day floor — it can never seal.
- A typical real gamer (1-year account, 100 days in the server, 2 counted
  roles) scores exactly 28 across 3 groups and seals.
- The reachable max is 31 (12+12+4+3); the 40 cap is a ceiling, not a target.

## Signals considered and DISCARDED

Security above ease: if a signal is not truly verifiable via the bot
token or a real OAuth flow, it scores 0 — it is not fudged in.

- **Avatar / display name:** readable, but settable in seconds. 0 pts.
- **Nitro (`premium_type` on the user object):** not reliably returned
  for other users to a bot token. Not used. Only `premium_since`
  (boosting, on the member object) is read.
- **Email/phone verified:** only present when fetching the current user
  (`@me`), not for other users via bot token. Not used.
- **Message count / activity:** the bot has no message-content intent and
  never reads messages, by design. Roles are the activity proxy.
- **Linked accounts (X / Telegram / Steam / GitHub):** Discord
  `connections` are only visible through user OAuth (`connections`
  scope), which is not configured. The breakdown shows the signal as
  0/unavailable until a real OAuth app lands. A typed @handle proves
  nothing and is never accepted.
- **MAC address:** impossible on the web — see "IP, MAC and abuse" below.

## Anti-Sybil, and what the wallet path keeps

- **Wallet path untouched.** Social passes live in `v2_social_passes`,
  never in `v2_users`/`v2_passes`. Social users get no website session,
  no dashboard, no API keys, no ZK credential, no `/api/pass/recheck` —
  every one of those routes requires a wallet session
  (`session.address`) and a social user has none, so they 401. The
  wallet seal (50), threshold, and scoring code are unchanged, and the
  public API returns `verifiedHuman: false` for every social pass
  (integrators must check `verifiedHuman`, not the raw score).
- **One identity per Discord account, across both methods.** Unique
  constraints on `v2_discord_links` and `v2_social_discord_links`, plus
  cross-method checks in `/api/discord/link`: a Discord account linked
  to a wallet pass cannot also take a social pass, and vice versa.
  `/unlink` removes both kinds of link and the roles granted.
- **Guild opt-in.** `allow_social` defaults to false; only an admin
  running `/setup social:true` enables it. `/stats` reports it.
- **Single-use link codes.** The social flow reuses the bot's existing
  link codes (15 min, stored only as SHA-256 hash). The code is the
  authentication: Discord signed the interaction that issued it, so the
  user id in it is proven, not claimed. Preconditions (guild setup,
  social enabled, no wallet link) are checked with a read-only peek
  *before* the code is burned, so a refusal never wastes the member's
  link.
- **Re-verification every 30 days.** Every `/verify` recomputes the
  score live from Discord. A *complete* live read replaces the stored
  score — it can go down (roles lost, left and rejoined, account sold),
  and when the seal is gone the role and the grant are removed too.
  A *partial* read (Discord API unreachable) lowers the stored score
  only after a 7-day grace without a complete read
  (`last_complete_at` on the pass, `partialReadLowers` in
  `lib/social.ts`): inside the grace it preserves the stored score,
  so a transient outage cannot strip a seal overnight — but a bought
  account cannot hide behind partial reads forever. `/check` shows
  the last verification date and warns when it is over 30 days old.
- **Free-plan cap counts social grants too.** `checkGrantAllowed`
  counts `v2_discord_grants` rows regardless of method.
- **Abuse velocity (see next section).** Completed social verifications
  are capped per IP and per browser fingerprint, per day and per hour,
  plus a per-guild wave cap (many completed social verifications in
  one guild in a short window pauses social verification there).

## IP, MAC and abuse — the honest evaluation

Dev asked: when a bot tries to create accounts, block it right away by
IP/MAC.

- **MAC: impossible on the web.** Browsers never expose the device MAC
  address — there is no web API for it, and WebRTC used to leak local
  IPs but modern browsers mDNS-obfuscate even those. Any product
  claiming to "block by MAC" on a website is lying, or shipping a
  native app with OS privileges. Spiral ID is a website, so we do not
  promise MAC blocking anywhere — not in copy, not in code.
- **IP: works, with caveats.** Rate limits and velocity caps by IP are
  implemented (`lib/abuse.ts`, shared Redis → Postgres → memory store,
  IPs stored only as SHA-256 hashes). Caveats, stated in the code:
  CGNAT, schools, offices and VPNs share one public IP, so a cap can
  hit innocent users behind the same NAT — and a VPN/proxy changes the
  IP entirely. Mitigations: the day caps count *completed* social
  verifications (not attempts, which an attacker could use to exhaust
  a victim's budget), and a blocked user can always verify with a
  wallet — the velocity cap never blocks the strong path.
- **The real equivalent of "block by MAC":** IP velocity + device /
  browser fingerprint + behaviour. The fingerprint is a client-side
  SHA-256 of ordinary browser attributes (user agent, language, screen,
  timezone, platform, cores) sent as a 64-hex value and validated
  server-side; it is a weak velocity signal by design (it changes with
  updates and can be spoofed), never an identity. The behaviour rule is
  the tripwire: many distinct Discord accounts verified from the same
  IP or the same browser in a short window is the farming pattern.
  Caps: 3 completed social verifications per IP per day, 2 per IP per
  hour; same numbers per fingerprint. A farm wanting 100 accounts
  needs 34+ IPs and 34+ distinct browsers — or a wallet history for
  each one.
- **Join-wave detection:** many completed social verifications in
  the SAME guild in a short window is the raid pattern. Cap: 10 per
  guild per hour, 50 per guild per day, counted on completions only
  (`v2_social_guild_velocity`). Honest limit: without a Discord
  gateway the bot cannot see joins themselves — completed
  verifications are the proxy for a wave. When tripped, social
  verification pauses for that guild until the window passes; wallet
  verification is unaffected.

## Attacks that still pass (explicit)

No system is bot-proof, and this path is the weaker one. What an
attacker can still do, and what it costs:

| Attack | Passes? | Cost to the attacker |
|---|---|---|
| Buy an aged Discord account, join the target guild months early, earn roles | Yes — seals | Account purchase (US$ 0.69–11) + months of lead time + human interaction for roles. At scale (N accounts), N × that cost, and every account must have joined *before* the airdrop/giveaway was announced. |
| Buy an aged account that already has roles in the target guild (e.g. buy a member's account) | Yes — seals | Account purchase; mitigated by 30-day re-verification and `/unlink`. |
| Create many accounts now, farm them later | Not for ≥ 180 days (account floor) and ≥ 60 days in-guild | Time-locked: farming is delayed months, not instant. |
| Buy Nitro / boost | Only +3 points; cannot seal alone | ~$10/month per account, for 3 of 28 points. |
| Steal/take over a real account (credential/token theft) | Yes — seals until the victim recovers it | Same as any Discord login compromise; out of scope for a verifier. |
| Server where roles are handed out freely (reaction roles for everyone) | Weakens the roles signal (+4 becomes cheap) | Admin-controlled: servers that give roles to everyone get less protection, and the docs say so. Admins who want the strong signal keep roles earned. Only non-managed roles count, and the Verified Human role itself never counts. |
| Colluding server admin enables social and grants roles by hand | Yes — the admin is trusted by definition | Out of scope: an admin can always grant any role manually. |
| VPN/proxy to dodge the IP cap | Dodges the IP cap, not the fingerprint cap, the guild wave cap, or the 180/60-day floors | Needs distinct browsers/fingerprints per account too. |
| Spoof the browser fingerprint | Dodges the fingerprint cap, not the IP cap or the floors | Fingerprint was never an identity, only a velocity signal. |

What the social path **cannot** do, by construction: earn the Verified
Human seal, reach 50 on the score leg, count as `verifiedHuman` in the API, get a ZK
proof, hold API keys, or log into the dashboard. A community that needs
the strong proof keeps the wallet bar; a community that enables social
accepts the weaker seal, labelled as such.

## What a social verification looks like in practice

1. Admin: `/setup role:@Verified Human social:true` (once).
2. Member: `/verify` in Discord → private link (15 min) → opens it →
   chooses **Verify without a wallet** (or **Verify with Wallet**).
3. Server scores the Discord account live (age + guild time + roles +
   boosting), creates/refreshes the social pass, links 1:1, and grants
   the role only if the guild allows social, the seal gate passes, and
   the Free monthly cap allows it.
4. Member: `/check` shows score, seal, and last verification date.
   After 30 days, `/verify` re-checks live; if the seal is gone, the
   role is removed. A partial read only lowers the score after 7 days
   without a complete read.
5. Member: `/unlink` removes the link and the role.

## Files

- `lib/social.ts` — scoring (pure, tested), seal gate, re-verification
  window (30d), partial-read grace (7d, `last_complete_at`),
  social-pass storage, live scoring via Discord.
- `lib/abuse.ts` — IP/fingerprint velocity (caps, hashed storage),
  guild wave detection, MAC note. `lib/fingerprint.ts` — client-side
  fingerprint.
- `lib/discord.ts` — `getGuildMemberProfile` (join date, counted roles,
  boosting), social link helpers, `allow_social` guild flag,
  `removeGrant`, `/setup social` option.
- `lib/db.ts` — `v2_social_passes` (+ `last_complete_at`),
  `v2_social_discord_links`, `v2_social_velocity`,
  `v2_social_guild_velocity`, `allow_social` (all additive).
- `app/api/discord/link/route.ts` — social branch (no session; the
  link code is the auth) + velocity + guild-wave checks +
  peek-before-consume.
- `app/api/discord/interactions/route.ts` — `/verify` (live
  re-verification, role removal on seal loss), `/check` (last verified
  date), `/setup social`, `/stats` (social on/off), `/unlink` (both
  link kinds).
- `components/DiscordLink.tsx` — "Verify without a Wallet" + fingerprint.
- `app/verify/page.tsx` — no-wallet explainer. `app/discord/page.tsx`,
  `app/docs/page.tsx` — copy. `lib/pass.ts`, `components/PassCard.tsx`,
  `lib/badge.ts`, `app/api/verify/[id]/route.ts` — social passes resolve
  as public passes with the Community Verified seal and
  `verifiedHuman: false`.
- `scripts/test-social.ts` — 76 checks (tiers, gate, floors, cap,
  re-verification, partial grace, providers, fingerprint, velocity
  caps, guild wave caps, wallet untouched) + opt-in DB integration
  (`RUN_SOCIAL_DB_TESTS=1`, incl. partial-lowers-after-grace).

## Phase 2 (not built, not promised as live)

- **Discord OAuth web login** for social users (session + dashboard
  for no-wallet users): needs a Discord OAuth app + `DISCORD_CLIENT_SECRET`
  in Vercel. Until then, social users have no website session — by
  design, not by omission. **Update 2026-12-19:** wallet-free
  identities CAN now link Discord through Basic Verified (`linkBasic`,
  `v2_identity_discord_links`, published 2026-12-18) — a Discord-OAuth
  web login for social users per se still does not exist, and social
  users still have no website session/dashboard of their own.
- **Linked accounts (X / Telegram):** real OAuth only — X OAuth app
  with server-side token exchange; Telegram Login Widget hash check
  against the bot token. Each verified connection would become a scored
  signal group and the cap/gate would be rebalanced; until then it
  scores 0 and the breakdown says so.

## To publish

1. ~~Deploy (code only; tables are created by `ensureSchema` on first
   use — no manual migration; `last_complete_at` and
   `v2_social_guild_velocity` are additive).~~ **Done 2026-12-17:**
   produção `dpl_cHJ1DVUvJfbfQij1kNxZimici2eW` READY (rollback
   `dpl_2RxeTzbrUsJBT6jyACM8Qw9rrkd2`).
2. Discord re-registers the `/setup` command (with the new `social`
   option) on the next PING — verify in the Developer Portal that the
   option appears. **Still to confirm live** (cannot be forced from
   the server; re-saving the interactions endpoint URL in the portal
   triggers a PING).
3. In a test guild: `/setup role:@Verified Human social:true`, then a
   no-wallet `/verify` with a real Discord account; confirm the role
   lands, `/check` shows the date, and `/stats` shows social on.
   Test the new numbers explicitly: a typical gamer (1-year account,
   100 days in the server, 2 counted roles) seals at 28; an aged
   account alone (12) and aged + long guild (24, 2 groups) do not.
4. Dev enables social on the official server only when he wants it —
   it stays off by default everywhere.
5. Do NOT publish the social path as "bot-proof" anywhere, and do
   NOT use it for airdrops, votes with value, paid campaigns, or
   token whitelists (see "Use policy" above). The copy already says
   "expensive to fake, not magic".
6. Do NOT publish the social path as "bot-proof" anywhere. The copy
   already says "expensive to fake, not magic".
