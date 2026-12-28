# Admin RBAC + step-up auth — plan (NOT implemented)

Audit 2026-12-28 §9 items 2–3. This is a plan only: no code, no
schema change, no decision. It needs Dev's call on who the
admins/roles are — today there is exactly one admin (Dev), and
one identity is root.

## Current state (as shipped)

- **One admin, one identity.** `lib/admin.ts` allowlists a single
  identity id via `SPIRALID_ADMIN_IDENTITY_ID`. Whoever holds a
  session for that identity has everything: API keys, guild plans,
  usage counts, and now the audit log (`v2_admin_audit`,
  audit 2026-12-28 §9). There is no read vs. write, no second
  operator.
- **Session is the only factor.** The admin session is a JWE
  cookie (`lib/session.ts`, A256GCM, httpOnly, secure in prod).
  Revocation exists (`getSession()` checks the jti denylist and
  watermarks), but nothing demands re-authentication for a
  destructive action: revoking a key is one click in
  `components/AdminClient.tsx` (UI confirmation only, no
  re-auth), and setting a guild plan is one form submit.
- **Rotation today:** change the env var + revoke all of the old
  identity's sessions (`lib/session.ts` `revokeAllIdentitySessions`).
  Documented here so the procedure is not improvised later.

## RBAC — when a second operator exists

Introduce `v2_admins (identity_id, role)`:

| Role | Can |
| --- | --- |
| `read` | View usage counts, guild plans, API keys (prefix/label only), audit log. No mutations. |
| `keys` | `read` + issue/revoke API keys. |
| `plans` | `read` + set guild plans. |
| `owner` | Everything (Dev today). |

Rules:

- `requireAdmin()` gains a role parameter; each route declares
  the role it needs (`usage`/`audit` → `read`, `api-keys` →
  `keys`, `guild-plan` → `plans`).
- The `owner` role stays a single identity id (the env var) until
  Dev names a second owner explicitly.
- The audit log records the acting identity id and role on every
  mutation (the column already exists: `v2_admin_audit.identity_id`).
- Do not build this before there is a second operator to name —
  roles with one member are ceremony, not security.

## Step-up auth — for destructive actions

Destructive actions: revoke API key, set guild plan (any plan),
issue API key (it creates a live credential).

Options, in order of preference:

1. **Wallet re-signature (preferred).** Before the destructive
   call, the admin signs a fresh one-time challenge with the
   wallet linked to the session (same `personal_sign` flow as
   verification, `lib/wallet-verify.ts`). The server verifies the
   signature against the session's wallet address, then allows
   that one action. No new secret, no new cookie; the wallet is
   the second factor the admin already has.
2. **Passkey re-auth.** Same shape, WebAuthn assertion against
   the session's registered passkey instead of a wallet
   signature. Better UX on mobile (Face ID), but only works if
   the admin has a passkey registered — Dev's passkey state is
   the open question here.
3. **Step-up cookie (fallback).** After a fresh sign-in, issue a
   second short-lived cookie (`step_up`, 10-minute TTL, httpOnly,
   same JWE construction) that destructive routes require. Weaker
   than 1–2 (a stolen session cookie usually comes with a fresh
   sign-in behind it), but it bounds the window after a cookie
   theft and needs no wallet/passkey at hand.

Decision needed from Dev: which option (1, 2, or 3), and whether
step-up applies to all three destructive actions or only revoke +
guild-plan changes. Until then, the current state stands: session
only, with the audit log as the detective control.

## What is NOT in this plan

- No change to the 404 denial (the panel must not reveal it
  exists) and no change to the fail-closed gate.
- No API-key expiry/scope (audit §9 item 5, P2 — separate
  decision: `expires_at` default 90 days + `scope`
  e.g. `verify:read`).
- No pagination of `listAllApiKeys()` (audit §9 item 7, P3 —
  acceptable at current volume: 0 keys in Stripe livemode).
