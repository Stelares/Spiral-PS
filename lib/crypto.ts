import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Encryption at rest for sensitive fields (today: sign-in nonces).
 *
 * Envelope encryption, the same pattern the big clouds use, sized for us:
 * each value gets a fresh random data-encryption key (DEK), the value is
 * encrypted with AES-256-GCM under the DEK, and the DEK is wrapped with
 * AES-256-GCM under a key-encryption key (KEK) derived via HKDF from
 * SPIRALID_ENCRYPTION_KEY (preferred) or SESSION_SECRET.
 *
 * Rotating the KEK later only requires re-wrapping DEKs, not re-encrypting
 * data. Moving the KEK into a KMS/HSM is the documented next step
 * (see SECURITY.md). Format: enc:v1:<wrapped-dek>:<ciphertext>, each part
 * base64url(iv).base64url(tag).base64url(data).
 */

const PREFIX = "enc:v1:";

/**
 * P1-5 — legacy-secret grace. `SPIRAL_ID_SECRET` (pre-rebuild) stays
 * ONLY as a decrypt candidate for ciphertext created before the
 * rebuild, and only while `SPIRALID_LEGACY_SECRETS` is not "0".
 * Removal date: 2027-06-18 — after that date the candidate is
 * deleted from the code (and the env var must already be deleted in
 * Vercel). Nothing new is ever encrypted with it. Set
 * `SPIRALID_LEGACY_SECRETS=0` to disable legacy candidates now.
 */
export const LEGACY_SECRET_REMOVAL_DATE = "2027-06-18";
export function legacySecretsEnabled(): boolean {
  return process.env.SPIRALID_LEGACY_SECRETS !== "0";
}

/** SHA-256 hex digest of a value — the one-liner previously copied in ~15 places. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * SHA-256 hex digest of a scoped value (`scope:value`). The scope
 * prefix keeps hashes for different purposes unlinkable (a token hash
 * is never also a nonce hash). Preserves each call site's exact
 * prefix; call sites whose prefix uses a different separator (e.g.
 * the ZK `\n` prefixes in lib/zk.ts) use `sha256Hex` directly with
 * the full string instead.
 */
export function sha256Scoped(scope: string, value: string): string {
  return sha256Hex(`${scope}:${value}`);
}

/**
 * P2-3/P2-12 — Discord guild/user/role ids are identifiers: log only
 * a truncated SHA-256 hash, never the raw id. Shared helper (was a
 * local copy in app/api/discord/interactions/route.ts); the
 * `discord:<scope>:` prefix keeps these hashes unlinkable from other
 * scoped hashes, and the values are identical to the P2-3 ones.
 */
export function discordIdHash(scope: "guild" | "user" | "role", id: string): string {
  return sha256Hex(`discord:${scope}:${id}`).slice(0, 16);
}

/**
 * Audit 2026-12-26 (§2.2, §2.6 item 6) — database lookup hash for a
 * Discord id. Full 64-hex SHA-256 (never truncated: this is a
 * uniqueness/lookup key, not a log mask), under a DIFFERENT scope
 * prefix (`spiral-db:discord:`) from the log hashes above, so a
 * database hash can never be matched against a log line. The id
 * columns themselves hold the AES-256-GCM ciphertext from
 * encryptField (legacy plaintext passes through decryptField), and
 * every lookup/uniqueness check runs against this hash column.
 */
export function discordDbHash(scope: "guild" | "user" | "role", id: string): string {
  return sha256Hex(`spiral-db:discord:${scope}:${id}`);
}

/**
 * Decrypts a database id column (ciphertext from encryptField, or a
 * legacy plaintext row — decryptField passes those through). Null
 * when the value is missing or undecryptable: callers treat that as
 * "no such id" (fail-closed) instead of crashing the request.
 */
export function decryptId(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return decryptField(value);
  } catch {
    return null;
  }
}

/**
 * Constant-time hash comparison helper — the single timing-safe
 * comparison for the codebase (M3). Accepts strings (hex digests,
 * state/nonce values) or Buffers (e.g. the WebAuthn rpIdHash in
 * lib/passkey.ts). The length check is part of the guarantee: a
 * copy without it would leak through timingSafeEqual's throw on
 * unequal lengths, so every call site must go through here.
 */
export function hashesEqual(a: string | Buffer, b: string | Buffer): boolean {
  const ba = Buffer.isBuffer(a) ? a : Buffer.from(a);
  const bb = Buffer.isBuffer(b) ? b : Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export type SecretPurpose =
  | "field-encryption"
  | "api-key-pepper"
  | "connect-client-pepper"
  | "credential-verify"
  | "recovery-code-pepper";

/**
 * The single source for server-secret candidate lists (DUP-A5).
 * Every purpose shares the same shape — env vars in preference
 * order, filtered to set values, deduplicated, first entry is the
 * primary (new values are hashed/encrypted under it), the rest are
 * verify/decrypt-only during rotation — but each purpose keeps its
 * EXACT effective list, including its subtle variations:
 *
 * - "field-encryption" (lib/crypto.ts kekCandidates): dedicated key,
 *   `_PREVIOUS`, SESSION_SECRET, legacy SPIRAL_ID_SECRET when enabled.
 * - "api-key-pepper" (lib/api-keys.ts): dedicated pepper, `_PREVIOUS`,
 *   SESSION_SECRET, legacy SPIRAL_ID_SECRET when enabled, and
 *   SPIRALID_ENCRYPTION_KEY LAST (deliberate: defining the encryption
 *   key must not change the pepper and strand existing API keys).
 * - "connect-client-pepper" (lib/connect-server.ts): dedicated pepper,
 *   `_PREVIOUS`, SESSION_SECRET — no legacy candidate, no encryption key.
 * - "credential-verify" (lib/credential.ts, verifySecrets): the
 *   credential signing secrets, passed in as `extra` (their dedicated
 *   key logic stays in lib/credential.ts), plus SESSION_SECRET and the
 *   legacy SPIRAL_ID_SECRET when enabled, verify-only.
 * - "recovery-code-pepper" (lib/auth-identity.ts): dedicated pepper,
 *   `_PREVIOUS`, SESSION_SECRET — no legacy candidate, no encryption
 *   key (same list shape as "connect-client-pepper").
 *
 * No purpose gains or loses a secret here: changing what is accepted
 * for a purpose is a security decision, not a refactor.
 */
export function secretCandidates(purpose: SecretPurpose, extra: string[] = []): string[] {
  const legacy = legacySecretsEnabled() ? [process.env.SPIRAL_ID_SECRET] : [];
  let secrets: (string | undefined)[];
  switch (purpose) {
    case "field-encryption":
      secrets = [
        process.env.SPIRALID_ENCRYPTION_KEY,
        process.env.SPIRALID_ENCRYPTION_KEY_PREVIOUS,
        process.env.SESSION_SECRET,
        ...legacy,
      ];
      break;
    case "api-key-pepper":
      secrets = [
        process.env.SPIRALID_API_KEY_PEPPER,
        process.env.SPIRALID_API_KEY_PEPPER_PREVIOUS,
        process.env.SESSION_SECRET,
        ...legacy,
        process.env.SPIRALID_ENCRYPTION_KEY,
      ];
      break;
    case "connect-client-pepper":
      secrets = [
        process.env.SPIRALID_CONNECT_CLIENT_PEPPER,
        process.env.SPIRALID_CONNECT_CLIENT_PEPPER_PREVIOUS,
        process.env.SESSION_SECRET,
      ];
      break;
    case "credential-verify":
      secrets = [...extra, process.env.SESSION_SECRET, ...legacy];
      break;
    case "recovery-code-pepper":
      secrets = [
        process.env.SPIRALID_RECOVERY_CODE_PEPPER,
        process.env.SPIRALID_RECOVERY_CODE_PEPPER_PREVIOUS,
        process.env.SESSION_SECRET,
      ];
      break;
  }
  return [...new Set(secrets.filter((value): value is string => Boolean(value)))];
}

function kekFrom(secret: string): Buffer {
  // Accept a raw 32-byte key (base64/hex) or any passphrase (HKDF-stretched).
  const raw = /^[A-Za-z0-9+/=_-]{43,44}$/.test(secret)
    ? Buffer.from(secret, "base64")
    : /^[a-fA-F0-9]{64}$/.test(secret)
      ? Buffer.from(secret, "hex")
      : null;
  if (raw && raw.length === 32) return raw;
  return Buffer.from(hkdfSync("sha256", secret, "spiral-id", "field-encryption-v1", 32));
}

/**
 * KEK candidates in preference order. Encryption always uses the first
 * (dedicated key when set); decryption tries each, so defining
 * SPIRALID_ENCRYPTION_KEY later — or rotating it while keeping the old
 * value in SPIRALID_ENCRYPTION_KEY_PREVIOUS — never strands existing
 * ciphertext. See the rotation runbook in SECURITY.md.
 */
function kekCandidates(): Buffer[] {
  // P1-5: SPIRAL_ID_SECRET stays ONLY as a decrypt candidate for
  // ciphertext created pre-rebuild; it never encrypts anything new
  // (secrets[0], the dedicated key, does). Removed entirely on
  // LEGACY_SECRET_REMOVAL_DATE (2027-06-18); disable sooner with
  // SPIRALID_LEGACY_SECRETS=0. Safe to drop once the env var itself
  // is deleted in Vercel — see SECURITY.md.
  // Candidate list itself lives in secretCandidates("field-encryption").
  const unique = secretCandidates("field-encryption");
  if (unique.length === 0) {
    // P2-11 (2026-12-28): no dev-fallback literal. A missing secret
    // used to silently mint encryption under a published constant
    // whenever NODE_ENV was mis-set; now it throws in every
    // environment. Local dev and tests must set SESSION_SECRET or
    // SPIRALID_ENCRYPTION_KEY (see .env.example).
    throw new Error("SPIRALID_ENCRYPTION_KEY or SESSION_SECRET is required");
  }
  return unique.map(kekFrom);
}

function kek(): Buffer {
  return kekCandidates()[0];
}

function seal(key: Buffer, plaintext: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, data].map((b) => b.toString("base64url")).join(".");
}

function open(key: Buffer, sealed: string): Buffer {
  const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export function encryptField(plaintext: string): string {
  const dek = randomBytes(32);
  const wrappedDek = seal(kek(), dek);
  const ciphertext = seal(dek, Buffer.from(plaintext, "utf8"));
  return `${PREFIX}${wrappedDek}:${ciphertext}`;
}

/** Decrypts an enc:v1 value; legacy plaintext values pass through unchanged
 *  so existing rows keep working during the additive migration. */
export function decryptField(value: string): string {
  if (!value.startsWith(PREFIX)) return value;
  const [wrappedDek, ciphertext] = value.slice(PREFIX.length).split(":");
  let lastError: unknown;
  for (const candidate of kekCandidates()) {
    try {
      const dek = open(candidate, wrappedDek);
      return open(dek, ciphertext).toString("utf8");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export function isEncryptedField(value: string): boolean {
  return value.startsWith(PREFIX);
}
