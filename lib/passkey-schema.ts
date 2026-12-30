import type { Pool } from "pg";

/**
 * Passkey tables. In their own module so lib/auth-identity.ts can
 * remove credentials while unlinking without importing lib/passkey.ts,
 * which imports auth-identity.
 */
const PASSKEY_DDL = `
CREATE TABLE IF NOT EXISTS v2_passkeys (
  credential_id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL,
  public_key_jwk JSONB NOT NULL,
  sign_count BIGINT NOT NULL DEFAULT 0,
  transports TEXT,
  aaguid TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS v2_passkeys_identity_idx ON v2_passkeys (identity_id);
CREATE TABLE IF NOT EXISTS v2_webauthn_challenges (
  challenge_hash TEXT PRIMARY KEY,
  identity_id TEXT,
  purpose TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_webauthn_challenges_expires_idx ON v2_webauthn_challenges (expires_at);
`;

const globalForPasskey = globalThis as unknown as { spiralPasskeySchemaReady?: Promise<void> };

export async function ensurePasskeySchema(pool: Pool): Promise<void> {
  globalForPasskey.spiralPasskeySchemaReady ??= pool.query(PASSKEY_DDL).then(() => undefined);
  try {
    await globalForPasskey.spiralPasskeySchemaReady;
  } catch (error) {
    globalForPasskey.spiralPasskeySchemaReady = undefined;
    throw error;
  }
}
