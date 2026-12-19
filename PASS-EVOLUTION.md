# Spiral Pass — Evolution (Roadmap §2, local)

Status: **local/dev only as a design step — no visual change to the live
pass page. No prod migration run.** This document describes what was
added in this step and what is still pending.

**Update 2026-12-19:** the additive code from this step (trust levels
in `lib/pass.ts`, QR helpers, reuse of P2-4 revocation and P2-9
revalidation) shipped with the production roadmap package 2026-12-18
~06:44 -03 (`dpl_GAt9QB9Ec1Emh71EbTwKyAmm1eup`) — still no visual
change to the live pass page; `PassQrCode` remains unwired and Advanced
remains unreachable.

## Verifiable QR — minimal payload

- New `lib/pass-qr.ts` (pure, no DB/network/secrets):
  - `passQrUrl(pass)` — the canonical public pass URL only
    (`/@handle`, `/p/<code>` or `/pass/<id>`). No query, no fragment.
  - `parseQrPayload(text)` / `isMinimalQrPayload(text)` — strict
    validation; rejects lookalike hosts, query params, fragments,
    wallet-like strings and JWT blobs.
  - `qrPayloadExposes(url)` — for a canonical URL, exactly
    `["public-pass-page"]`.
  - `passQrDataUrl(pass)` — QR image with the same `qrcode` options as
    `PassCard` (black on lime, 256 px), so the card look is unchanged.
- New `components/PassQrCode.tsx` — reusable server component using the
  existing `.pass-qr-wrap` / `.pass-qr` classes. **Not** wired into
  `PassCard` (the live card already renders its own QR from the same
  URL); it exists for future surfaces that need the QR block alone.
- What the QR exposes: the public pass page, nothing else. No wallet
  address, no exact score, no credential material. A verifier opens the
  page and checks the seal there, or verifies the signed Ed25519
  credential offline against `/.well-known/jwks.json`.
- Tests: `bun scripts/test-pass-qr.ts` — 15 QR minimality checks
  (canonical/short-code/long-id URLs, 7 rejection cases, image render).

## Expiry & revocation — reuse, don't reinvent

- Credential TTL stays **30 days** (`CREDENTIAL_TTL_SECONDS`,
  Ed25519/JWKS, `lib/credential.ts`).
- Revocation was **already implemented by the P1 team (P2-4)** and is
  reused here, not rebuilt:
  - Table `v2_revoked_credentials (jti_hash PK, expires_at, revoked_at)`
    in `lib/db.ts` (additive `CREATE TABLE IF NOT EXISTS`, same pattern
    as `v2_revoked_sessions`).
  - Only the SHA-256 hash of the credential `jti` is stored — never the
    credential, pass id or wallet. Rows expire with the credential
    (30 d max).
  - `verifyCredential()` checks the `jti` denylist before trusting the
    signature; `revokeCredential(jti, expiresAtMs?)` /
    `isCredentialRevoked(jti)` are the API.
  - No DB configured (local dev) → checks return "not revoked", revoke
    returns false. Fail-open by necessity in dev only; production
    always has a DB, and a verifier needing a revocation guarantee must
    treat DB-unavailable as "cannot confirm".
- Expired, revoked, tampered and wrong-audience credentials are all
  rejected by the existing verify path (see `scripts/test-credential.ts`
  + the revocation checks in `scripts/test-pass-qr.ts`).

## Revalidation — 90 days (P2-9, reused)

- `PASS_REVALIDATION_DAYS = 90`, `passNeedsRevalidation(scoreUpdatedAt)`
  and the read-only `needsRevalidation` flag on `SpiralPass` were
  already implemented by the P1 team (P2-9) and are reused here.
- Semantics: stale = nudge to Recheck, **not** a revocation. The seal
  is never revoked automatically; automatic expiry is a product
  decision for Dev. Unknown/invalid last-update counts as needing
  revalidation (fail-closed).

## Trust levels — meaning, separated from reputation

Levels (`TrustLevel` in `lib/pass.ts`, `trustLevelForPass()`):

| Level | Meaning |
| --- | --- |
| Unverified | No seal yet. |
| Community Verified | Discord-only proof (max 40 pts, seal at 28). Weaker by design, low-value use only. Never Verified Human. |
| Verified Human | Wallet proof, score ≥ 50 (the Verified Human seal). |
| Advanced | Verified Human **plus a fresh ZK proof on record**. Reserved. |

Rules:

- A level is **never** granted by a high score alone. It describes
  what was proven, not how active the wallet is. Score 100 without a
  ZK proof on record is Verified Human, not Advanced.
- Advanced is currently unreachable: the ZK-on-record signal does not
  exist yet (`zkVerified` on `SpiralPass` is an opt-in future field,
  default absent). Nothing is Advanced today, and no seal is granted
  by levels alone — levels only label what the existing seals already
  prove.
- Levels are separate from the Trust Engine dimensions (reputation /
  credential confidence / Sybil resistance, `lib/trust-engine.ts`):
  the score measures observed history, the level states the proof.

## Compatibility

- Old passes, credentials, API contracts, Discord bot and seal criteria
  are unchanged. QR payload is the same URL `PassCard` already encodes.
- No prod migration was run; the only DDL touched is additive
  (`CREATE TABLE IF NOT EXISTS`), and the revocation table already
  existed in the DDL from the P1 work.

## Pending (needs Dev / a later step)

- Wire `PassQrCode` into a surface (or leave `PassCard` as-is).
- ZK-on-record signal that would make Advanced attainable.
- Any decision on automatic seal expiry (product decision, not taken).
- Production revocation pruning job (expired rows are deleted
  opportunistically on revoke today).
