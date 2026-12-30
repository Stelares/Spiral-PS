import {
  createHash,
  createPublicKey,
  createVerify,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { ensureSchema, getDb } from "./db";
import type { Pool } from "pg";
import { sha256Hex } from "./crypto";
import { ensureIdentitySchema, hashSubject, hashesEqual, listLinkedAccounts } from "./auth-identity";
import { maskMiddle } from "./pass";
import { ensurePasskeySchema } from "./passkey-schema";

export { ensurePasskeySchema };

/**
 * Passkeys / WebAuthn (slice B).
 *
 * Server-side WebAuthn with NO new dependency: ES256/RS256 signatures
 * are verified with node:crypto, COSE keys are parsed from a minimal
 * vendored CBOR decoder in this file, and challenges are single-use,
 * 5-minute, SHA-256-hashed at rest.
 *
 * Honest scope: a passkey proves possession of a device credential.
 * It does NOT prove humanity — the UI must say so, and a passkey
 * never raises the humanity score or grants the Verified Human seal.
 *
 * Identity: the wallet address (lowercased), the same identity the
 * wallet session in lib/session.ts carries. A passkey is an
 * *additional* login method for that identity; the wallet sign-in
 * always remains, so deleting the last passkey never strands the
 * account (see deletePasskey).
 *
 * RP ID is derived from the request host, never hardcoded to
 * production: "spiralid.com" for *.spiralid.com, "localhost" for
 * localhost, otherwise the request host itself (so Vercel previews
 * get their own RP ID instead of a broken prod one).
 */

export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60_000;
export const PASSKEY_TIMEOUT_MS = 60_000;

/** Identity ids are lowercase hex (generated lowercase, stored
 *  lowercase). Normalize once at each entry point so every store
 *  lookup and comparison uses the same form — lowercase is
 *  idempotent, so this never changes behaviour. */
export function normalizeIdentityId(identityId: string): string {
  return identityId.toLowerCase();
}

export class PasskeyError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* RP ID / origin                                                      */
/* ------------------------------------------------------------------ */

export function rpIdForHost(host: string | null | undefined): string {
  const hostname = (host ?? "").split(":")[0].trim().toLowerCase();
  if (!hostname) return "localhost";
  if (hostname === "spiralid.com" || hostname.endsWith(".spiralid.com")) return "spiralid.com";
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1") {
    return "localhost";
  }
  return hostname;
}

function isLocalRpId(rpId: string): boolean {
  return rpId === "localhost";
}

/** The origin a genuine ceremony for this RP ID must come from. */
export function originAllowed(origin: string, rpId: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const hostname = url.hostname.toLowerCase();
  const hostOk = isLocalRpId(rpId)
    ? hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
    : hostname === rpId || hostname.endsWith(`.${rpId}`);
  if (!hostOk) return false;
  if (url.protocol === "https:") return true;
  // Plain http only on localhost (dev). Production RP IDs require https.
  return isLocalRpId(rpId) && url.protocol === "http:";
}

/* ------------------------------------------------------------------ */
/* base64url                                                           */
/* ------------------------------------------------------------------ */

export function b64urlEncode(data: Buffer | Uint8Array): string {
  return Buffer.from(data).toString("base64url");
}

export function b64urlDecode(value: string): Buffer {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]*$/.test(value)) {
    throw new PasskeyError("BAD_ENCODING", "Value is not valid base64url");
  }
  const buf = Buffer.from(value, "base64url");
  // Round-trip check: rejects strings whose padding/bits don't survive.
  if (buf.toString("base64url") !== value) {
    throw new PasskeyError("BAD_ENCODING", "Value is not canonical base64url");
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* Minimal CBOR decoder (definite + indefinite lengths; no tags)      */
/* Only what attestationObject / COSE keys need: ints, bytes, text,   */
/* arrays, maps, booleans, null, floats. Tags are rejected — no       */
/* attestation format we accept uses them.                             */
/* ------------------------------------------------------------------ */

class CborReader {
  private pos = 0;
  constructor(private readonly buf: Buffer) {}

  decode(): unknown {
    const value = this.readValue();
    if (this.pos !== this.buf.length) {
      throw new PasskeyError("BAD_CBOR", "Trailing bytes after CBOR value");
    }
    return value;
  }

  private readByte(): number {
    if (this.pos >= this.buf.length) throw new PasskeyError("BAD_CBOR", "Unexpected end of CBOR data");
    return this.buf[this.pos++] as number;
  }

  private readBytes(n: number): Buffer {
    if (this.pos + n > this.buf.length) throw new PasskeyError("BAD_CBOR", "Unexpected end of CBOR data");
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return Buffer.from(out);
  }

  /** Returns length, or -1 for indefinite length. */
  private readLength(additional: number): number {
    if (additional < 24) return additional;
    if (additional === 24) return this.readByte();
    if (additional === 25) return this.readBytes(2).readUInt16BE(0);
    if (additional === 26) return this.readBytes(4).readUInt32BE(0);
    if (additional === 27) {
      const hi = this.readBytes(4).readUInt32BE(0);
      const lo = this.readBytes(4).readUInt32BE(0);
      if (hi !== 0 || lo > Number.MAX_SAFE_INTEGER) throw new PasskeyError("BAD_CBOR", "CBOR length too large");
      return lo;
    }
    if (additional === 31) return -1;
    throw new PasskeyError("BAD_CBOR", `Unsupported CBOR additional info ${additional}`);
  }

  private readValue(): unknown {
    const initial = this.readByte();
    const major = initial >> 5;
    const additional = initial & 0x1f;
    switch (major) {
      case 0: {
        return this.readLength(additional);
      }
      case 1: {
        return -1 - this.readLength(additional);
      }
      case 2: {
        const len = this.readLength(additional);
        if (len === -1) {
          // Indefinite byte string: concatenated chunks until break.
          const chunks: Buffer[] = [];
          for (;;) {
            const b = this.readByte();
            if (b === 0xff) break;
            if (b >> 5 !== 2) throw new PasskeyError("BAD_CBOR", "Bad chunk in indefinite byte string");
            chunks.push(this.readBytes(this.readLength(b & 0x1f)));
          }
          return Buffer.concat(chunks);
        }
        return this.readBytes(len);
      }
      case 3: {
        const len = this.readLength(additional);
        if (len === -1) {
          let text = "";
          for (;;) {
            const b = this.readByte();
            if (b === 0xff) break;
            if (b >> 5 !== 3) throw new PasskeyError("BAD_CBOR", "Bad chunk in indefinite text string");
            text += this.readBytes(this.readLength(b & 0x1f)).toString("utf8");
          }
          return text;
        }
        return this.readBytes(len).toString("utf8");
      }
      case 4: {
        const len = this.readLength(additional);
        const items: unknown[] = [];
        if (len === -1) {
          for (;;) {
            if (this.pos < this.buf.length && this.buf[this.pos] === 0xff) { this.pos++; break; }
            items.push(this.readValue());
          }
          return items;
        }
        for (let i = 0; i < len; i++) items.push(this.readValue());
        return items;
      }
      case 5: {
        const len = this.readLength(additional);
        const map = new Map<unknown, unknown>();
        const readPair = () => map.set(this.readValue(), this.readValue());
        if (len === -1) {
          for (;;) {
            if (this.pos < this.buf.length && this.buf[this.pos] === 0xff) { this.pos++; break; }
            readPair();
          }
          return map;
        }
        for (let i = 0; i < len; i++) readPair();
        return map;
      }
      case 6: {
        throw new PasskeyError("BAD_CBOR", "CBOR tags are not supported");
      }
      case 7: {
        if (additional === 20) return false;
        if (additional === 21) return true;
        if (additional === 22) return null;
        if (additional === 23) return undefined;
        if (additional === 25) return this.readBytes(2).readFloatBE(0);
        if (additional === 26) return this.readBytes(4).readFloatBE(0);
        if (additional === 27) return this.readBytes(8).readDoubleBE(0);
        if (additional === 31) throw new PasskeyError("BAD_CBOR", "Unexpected CBOR break");
        throw new PasskeyError("BAD_CBOR", `Unsupported CBOR simple value ${additional}`);
      }
      default:
        throw new PasskeyError("BAD_CBOR", "Invalid CBOR major type");
    }
  }
}

export function decodeCbor(data: Buffer): unknown {
  return new CborReader(data).decode();
}

/* ------------------------------------------------------------------ */
/* Challenge store (single-use, hashed at rest, 5-min TTL)            */
/* ------------------------------------------------------------------ */

export type ConsumedChallenge =
  | { ok: true; identityId: string | null }
  | { ok: false };

export interface ChallengeStore {
  create(identityId: string | null, purpose: "registration" | "authentication", ttlMs?: number): Promise<{ challenge: string }>;
  /** Atomically consumes a challenge; ok:false when it expired, was
   *  already used, or was never issued. identityId is null for a
   *  discoverable-login challenge (no identity bound at issue time)
   *  — that is a valid outcome, not an error, so it is not null. */
  consume(challenge: string, purpose: "registration" | "authentication"): Promise<ConsumedChallenge>;
}

function challengeHash(challenge: string): string {
  return sha256Hex(challenge);
}

class MemoryChallengeStore implements ChallengeStore {
  private readonly rows = new Map<string, { identityId: string | null; purpose: string; expiresAt: number }>();

  async create(identityId: string | null, purpose: "registration" | "authentication", ttlMs = PASSKEY_CHALLENGE_TTL_MS) {
    const challenge = b64urlEncode(randomBytes(32));
    this.rows.set(challengeHash(challenge), { identityId, purpose, expiresAt: Date.now() + ttlMs });
    return { challenge };
  }

  async consume(challenge: string, purpose: "registration" | "authentication"): Promise<ConsumedChallenge> {
    const key = challengeHash(challenge);
    const row = this.rows.get(key);
    this.rows.delete(key); // Single-use even on failure.
    if (!row || row.purpose !== purpose || row.expiresAt <= Date.now()) return { ok: false };
    return { ok: true, identityId: row.identityId };
  }
}

class DbChallengeStore implements ChallengeStore {
  constructor(private readonly pool: Pool) {}

  async create(identityId: string | null, purpose: "registration" | "authentication", ttlMs = PASSKEY_CHALLENGE_TTL_MS) {
    const challenge = b64urlEncode(randomBytes(32));
    await ensurePasskeySchema(this.pool);
    await this.pool.query(
      `INSERT INTO v2_webauthn_challenges (challenge_hash, identity_id, purpose, expires_at)
       VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))`,
      [challengeHash(challenge), identityId, purpose, Date.now() + ttlMs],
    );
    return { challenge };
  }

  async consume(challenge: string, purpose: "registration" | "authentication"): Promise<ConsumedChallenge> {
    await ensurePasskeySchema(this.pool);
    const { rows } = await this.pool.query<{ identity_id: string | null }>(
      `UPDATE v2_webauthn_challenges SET used_at = now()
       WHERE challenge_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
       RETURNING identity_id`,
      [challengeHash(challenge), purpose],
    );
    // Opportunistic cleanup of expired challenges.
    await this.pool.query("DELETE FROM v2_webauthn_challenges WHERE expires_at <= now()").catch(() => null);
    const row = rows[0];
    if (!row) return { ok: false };
    return { ok: true, identityId: row.identity_id };
  }
}

/* ------------------------------------------------------------------ */
/* Passkey store                                                       */
/* ------------------------------------------------------------------ */

export interface StoredPasskey {
  credentialId: string; // base64url
  identityId: string;
  publicKeyJwk: Record<string, unknown>;
  signCount: number;
  transports: string[] | null;
  aaguid: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/**
 * Is this key an identity id? Passkeys registered from a wallet-only
 * session are stored under the wallet address instead; they never had
 * a v2_linked_accounts row, so the link rule does not apply to them.
 */
function isIdentityKey(identityId: string): boolean {
  return identityId.startsWith("identity_");
}

export interface PasskeyStore {
  /** The stored row, linked or not. Check isLinked before trusting it. */
  get(credentialId: string): Promise<StoredPasskey | null>;
  /**
   * Is the credential still a login method of its identity? Rows can
   * outlive their link (unlinking used to remove only the link), and
   * such a row must never sign anyone in.
   */
  isLinked(passkey: Pick<StoredPasskey, "credentialId" | "identityId">): Promise<boolean>;
  /** Linked passkeys only. */
  list(identityId: string): Promise<StoredPasskey[]>;
  save(passkey: Omit<StoredPasskey, "createdAt" | "lastUsedAt">): Promise<void>;
  updateCounter(credentialId: string, signCount: number): Promise<void>;
  /** Removes the credential and its link together. */
  delete(credentialId: string): Promise<boolean>;
  count(identityId: string): Promise<number>;
}

class MemoryPasskeyStore implements PasskeyStore {
  private readonly rows = new Map<string, StoredPasskey>();
  constructor(private readonly unlinked: ReadonlySet<string>) {}

  async get(credentialId: string) {
    return this.rows.get(credentialId) ?? null;
  }
  async isLinked(passkey: Pick<StoredPasskey, "credentialId" | "identityId">) {
    return !isIdentityKey(passkey.identityId) || !this.unlinked.has(passkey.credentialId);
  }
  async list(identityId: string) {
    return [...this.rows.values()].filter(
      (row) => row.identityId === identityId && (!isIdentityKey(identityId) || !this.unlinked.has(row.credentialId)),
    );
  }
  async save(passkey: Omit<StoredPasskey, "createdAt" | "lastUsedAt">) {
    const now = new Date().toISOString();
    this.rows.set(passkey.credentialId, { ...passkey, createdAt: now, lastUsedAt: null });
  }
  async updateCounter(credentialId: string, signCount: number) {
    const row = this.rows.get(credentialId);
    if (row) {
      row.signCount = signCount;
      row.lastUsedAt = new Date().toISOString();
    }
  }
  async delete(credentialId: string) {
    return this.rows.delete(credentialId);
  }
  async count(identityId: string) {
    return (await this.list(identityId)).length;
  }
}

class DbPasskeyStore implements PasskeyStore {
  constructor(private readonly pool: Pool) {}

  private rowToStored(row: {
    credential_id: string;
    identity_id: string;
    public_key_jwk: Record<string, unknown>;
    sign_count: string | number;
    transports: string | null;
    aaguid: string | null;
    created_at: Date;
    last_used_at: Date | null;
  }): StoredPasskey {
    return {
      credentialId: row.credential_id,
      identityId: row.identity_id,
      publicKeyJwk: row.public_key_jwk,
      signCount: Number(row.sign_count),
      transports: row.transports ? (JSON.parse(row.transports) as string[]) : null,
      aaguid: row.aaguid,
      createdAt: new Date(row.created_at).toISOString(),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    };
  }

  async get(credentialId: string) {
    await ensurePasskeySchema(this.pool);
    const { rows } = await this.pool.query("SELECT * FROM v2_passkeys WHERE credential_id = $1", [credentialId]);
    return rows[0] ? this.rowToStored(rows[0]) : null;
  }
  private async linkedHashes(identityId: string): Promise<Set<string>> {
    await ensureIdentitySchema();
    const { rows } = await this.pool.query<{ provider_subject_hash: string }>(
      "SELECT provider_subject_hash FROM v2_linked_accounts WHERE identity_id = $1 AND provider = 'passkey'",
      [identityId],
    );
    return new Set(rows.map((row) => row.provider_subject_hash));
  }
  async isLinked(passkey: Pick<StoredPasskey, "credentialId" | "identityId">) {
    if (!isIdentityKey(passkey.identityId)) return true;
    return (await this.linkedHashes(passkey.identityId)).has(hashSubject(passkey.credentialId));
  }
  async list(identityId: string) {
    await ensurePasskeySchema(this.pool);
    const { rows } = await this.pool.query(
      "SELECT * FROM v2_passkeys WHERE identity_id = $1 ORDER BY created_at ASC",
      [identityId],
    );
    const stored = rows.map((row) => this.rowToStored(row));
    if (stored.length === 0 || !isIdentityKey(identityId)) return stored;
    const linked = await this.linkedHashes(identityId);
    return stored.filter((row) => linked.has(hashSubject(row.credentialId)));
  }
  async save(passkey: Omit<StoredPasskey, "createdAt" | "lastUsedAt">) {
    await ensurePasskeySchema(this.pool);
    await this.pool.query(
      `INSERT INTO v2_passkeys (credential_id, identity_id, public_key_jwk, sign_count, transports, aaguid)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        passkey.credentialId,
        passkey.identityId,
        JSON.stringify(passkey.publicKeyJwk),
        passkey.signCount,
        passkey.transports ? JSON.stringify(passkey.transports) : null,
        passkey.aaguid,
      ],
    );
  }
  async updateCounter(credentialId: string, signCount: number) {
    await ensurePasskeySchema(this.pool);
    await this.pool.query(
      "UPDATE v2_passkeys SET sign_count = $2, last_used_at = now() WHERE credential_id = $1",
      [credentialId, signCount],
    );
  }
  async delete(credentialId: string) {
    await ensurePasskeySchema(this.pool);
    await ensureIdentitySchema();
    // One statement, so the credential and its link go together.
    const { rows } = await this.pool.query<{ credential_id: string }>(
      `WITH gone AS (
         DELETE FROM v2_passkeys WHERE credential_id = $1 RETURNING credential_id, identity_id
       ), link AS (
         DELETE FROM v2_linked_accounts l USING gone
         WHERE l.identity_id = gone.identity_id AND l.provider = 'passkey' AND l.provider_subject_hash = $2
       )
       SELECT credential_id FROM gone`,
      [credentialId, hashSubject(credentialId)],
    );
    return rows.length > 0;
  }
  async count(identityId: string) {
    return (await this.list(identityId)).length;
  }
}

export interface PasskeyStores {
  challenges: ChallengeStore;
  passkeys: PasskeyStore;
}

/** Memory stores for tests / no-DB dev; shared so a test can register
 *  then authenticate against the same store. `unlinked` holds the
 *  credential ids to treat as no longer linked to their identity. */
export function createMemoryStores(unlinked: ReadonlySet<string> = new Set()): PasskeyStores {
  return { challenges: new MemoryChallengeStore(), passkeys: new MemoryPasskeyStore(unlinked) };
}

const memoryStores = createMemoryStores();

/** DB stores when a database is configured, memory stores otherwise.
 *  Memory stores are per-process: fine for local dev/tests, but a
 *  production deploy without DATABASE_URL would not share passkeys
 *  across instances — the routes fail closed (503) when there is no
 *  DB, so passkeys never silently depend on memory in production. */
export function defaultStores(): PasskeyStores {
  const db = getDb();
  if (!db) return memoryStores;
  return { challenges: new DbChallengeStore(db), passkeys: new DbPasskeyStore(db) };
}

export function hasDatabase(): boolean {
  return getDb() !== null;
}

/* ------------------------------------------------------------------ */
/* WebAuthn JSON types (subset of the WebAuthn JSON API)               */
/* ------------------------------------------------------------------ */

export interface RegistrationResponseJson {
  id: string;
  rawId: string;
  type: string;
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports?: string[];
  };
}

export interface AuthenticationResponseJson {
  id: string;
  rawId: string;
  type: string;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string | null;
  };
}

interface ClientData {
  type: string;
  challenge: string;
  origin: string;
}

function parseClientData(raw: string, expectedType: "webauthn.create" | "webauthn.get", challenge: string, rpId: string): Buffer {
  let clientData: ClientData;
  let clientDataBytes: Buffer;
  try {
    clientDataBytes = b64urlDecode(raw);
    clientData = JSON.parse(clientDataBytes.toString("utf8")) as ClientData;
  } catch {
    throw new PasskeyError("BAD_CLIENT_DATA", "clientDataJSON is not valid JSON");
  }
  if (clientData.type !== expectedType) {
    throw new PasskeyError("BAD_CLIENT_DATA", `Wrong ceremony type: ${clientData.type}`);
  }
  if (clientData.challenge !== challenge) {
    throw new PasskeyError("CHALLENGE_MISMATCH", "Challenge does not match the one issued");
  }
  if (!originAllowed(clientData.origin, rpId)) {
    throw new PasskeyError("BAD_ORIGIN", `Origin ${clientData.origin} is not allowed for this site`);
  }
  return clientDataBytes;
}

/* ------------------------------------------------------------------ */
/* Authenticator data + COSE keys                                     */
/* ------------------------------------------------------------------ */

interface ParsedAuthData {
  rpIdHash: Buffer;
  flags: number;
  signCount: number;
  aaguid: string | null;
  credentialId: string | null;
  coseKey: Map<unknown, unknown> | null;
  authData: Buffer;
}

function parseAuthData(authData: Buffer, forRegistration: boolean): ParsedAuthData {
  if (authData.length < 37) throw new PasskeyError("BAD_AUTH_DATA", "Authenticator data too short");
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32] as number;
  const signCount = authData.readUInt32BE(33);
  let aaguid: string | null = null;
  let credentialId: string | null = null;
  let coseKey: Map<unknown, unknown> | null = null;
  if (flags & 0x40) {
    // Attested credential data present.
    if (authData.length < 55) throw new PasskeyError("BAD_AUTH_DATA", "Attested credential data truncated");
    aaguid = Buffer.from(authData.subarray(37, 53)).toString("hex");
    const credIdLen = authData.readUInt16BE(53);
    if (authData.length < 55 + credIdLen) throw new PasskeyError("BAD_AUTH_DATA", "Credential ID truncated");
    credentialId = b64urlEncode(authData.subarray(55, 55 + credIdLen));
    const coseBytes = authData.subarray(55 + credIdLen);
    const decoded = decodeCbor(coseBytes);
    if (!(decoded instanceof Map)) throw new PasskeyError("BAD_COSE_KEY", "COSE public key is not a CBOR map");
    coseKey = decoded;
  } else if (forRegistration) {
    throw new PasskeyError("BAD_AUTH_DATA", "Registration requires attested credential data");
  }
  return { rpIdHash, flags, signCount, aaguid, credentialId, coseKey, authData };
}

function coseKeyToJwk(coseKey: Map<unknown, unknown>): Record<string, unknown> {
  const kty = coseKey.get(1);
  const alg = coseKey.get(3);
  if (kty === 2 && alg === -7) {
    // EC2 / ES256 (P-256).
    const crv = coseKey.get(-1);
    const x = coseKey.get(-2);
    const y = coseKey.get(-3);
    if (crv !== 1 || !(x instanceof Buffer) || !(y instanceof Buffer) || x.length !== 32 || y.length !== 32) {
      throw new PasskeyError("BAD_COSE_KEY", "ES256 key must be P-256 with 32-byte x and y");
    }
    return { kty: "EC", crv: "P-256", x: b64urlEncode(x), y: b64urlEncode(y) };
  }
  if (kty === 3 && alg === -257) {
    // RSA / RS256.
    const n = coseKey.get(-1);
    const e = coseKey.get(-2);
    if (!(n instanceof Buffer) || !(e instanceof Buffer) || n.length === 0 || e.length === 0) {
      throw new PasskeyError("BAD_COSE_KEY", "RS256 key must carry n and e");
    }
    return { kty: "RSA", n: b64urlEncode(n), e: b64urlEncode(e) };
  }
  throw new PasskeyError("UNSUPPORTED_ALG", `Unsupported COSE key (kty=${String(kty)}, alg=${String(alg)})`);
}

function jwkToKeyObject(jwk: Record<string, unknown>): KeyObject {
  try {
    return createPublicKey({ key: jwk as never, format: "jwk" });
  } catch {
    throw new PasskeyError("BAD_PUBLIC_KEY", "Stored public key is not a valid JWK");
  }
}

function verifySignature(jwk: Record<string, unknown>, data: Buffer, signature: Buffer): boolean {
  const key = jwkToKeyObject(jwk);
  try {
    // WebAuthn §6.5.5: ES256 signatures are ASN.1 DER (not the raw
    // R||S form JOSE uses), which is node's default for EC keys.
    if (jwk.kty === "EC" || jwk.kty === "RSA") {
      return createVerify("SHA256").update(data).verify(key, signature);
    }
  } catch {
    return false;
  }
  throw new PasskeyError("UNSUPPORTED_ALG", `Unsupported stored key type ${String(jwk.kty)}`);
}

function checkRpIdHash(rpIdHash: Buffer, rpId: string): void {
  const expected = createHash("sha256").update(rpId, "utf8").digest();
  if (!hashesEqual(rpIdHash, expected)) {
    throw new PasskeyError("RP_ID_MISMATCH", "rpIdHash does not match this site");
  }
}

function checkUserPresent(flags: number): void {
  if ((flags & 0x01) === 0) {
    throw new PasskeyError("USER_NOT_PRESENT", "Authenticator did not confirm user presence");
  }
}

/* ------------------------------------------------------------------ */
/* Registration                                                        */
/* ------------------------------------------------------------------ */

export interface RegistrationOptions {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: "public-key"; alg: number }[];
  timeout: number;
  attestation: "none";
  authenticatorSelection: { residentKey: "preferred"; userVerification: "preferred"; requireResidentKey: boolean };
  excludeCredentials: { type: "public-key"; id: string; transports?: string[] }[];
}

export async function registrationOptions(
  identityId: string,
  displayName: string,
  host: string | null | undefined,
  stores: PasskeyStores = defaultStores(),
): Promise<RegistrationOptions> {
  const rpId = rpIdForHost(host);
  const identity = normalizeIdentityId(identityId);
  const { challenge } = await stores.challenges.create(identity, "registration");
  const existing = await stores.passkeys.list(identity);
  return {
    challenge,
    rp: { name: "Spiral ID", id: rpId },
    user: {
      id: b64urlEncode(Buffer.from(identity, "utf8")),
      // The name is what the device shows in the passkey picker — it
      // used to be the raw identity id (41 chars of hex), which looked
      // like a giant random key. The identity binding lives in `id`
      // (userHandle), never in `name`, so showing the display name
      // here is safe. Existing passkeys keep the old name; only new
      // ones pick this up.
      name: displayName,
      displayName,
    },
    pubKeyCredParams: [
      { type: "public-key", alg: -7 }, // ES256
      { type: "public-key", alg: -257 }, // RS256
    ],
    timeout: PASSKEY_TIMEOUT_MS,
    attestation: "none",
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
      requireResidentKey: false,
    },
    excludeCredentials: existing.map((cred) => ({
      type: "public-key" as const,
      id: cred.credentialId,
      ...(cred.transports ? { transports: cred.transports as AuthenticatorTransport[] } : {}),
    })),
  };
}

export async function verifyRegistration(
  identityId: string,
  challenge: string,
  response: RegistrationResponseJson,
  host: string | null | undefined,
  stores: PasskeyStores = defaultStores(),
): Promise<{ credentialId: string; transports: string[]; aaguid: string | null }> {
  const rpId = rpIdForHost(host);
  const identity = normalizeIdentityId(identityId);
  if (response.type !== "public-key") throw new PasskeyError("BAD_RESPONSE", "Not a public-key credential");
  // Consume first: a challenge is single-use even when verification fails.
  const consumed = await stores.challenges.consume(challenge, "registration");
  if (!consumed.ok) {
    throw new PasskeyError("CHALLENGE_INVALID", "Challenge expired, already used, or never issued");
  }
  const boundIdentity = consumed.identityId;
  if (boundIdentity !== identity) {
    throw new PasskeyError("CHALLENGE_MISMATCH", "Challenge was issued for a different identity");
  }
  const clientDataBytes = parseClientData(response.response.clientDataJSON, "webauthn.create", challenge, rpId);

  let attestation: unknown;
  try {
    attestation = decodeCbor(b64urlDecode(response.response.attestationObject));
  } catch (error) {
    if (error instanceof PasskeyError) throw error;
    throw new PasskeyError("BAD_ATTESTATION", "attestationObject is not valid CBOR");
  }
  if (!(attestation instanceof Map)) throw new PasskeyError("BAD_ATTESTATION", "attestationObject is not a CBOR map");
  const fmt = attestation.get("fmt");
  const attStmt = attestation.get("attStmt");
  const authDataRaw = attestation.get("authData");
  if (!(attStmt instanceof Map) || !(authDataRaw instanceof Buffer)) {
    throw new PasskeyError("BAD_ATTESTATION", "attestationObject is missing attStmt or authData");
  }
  if (fmt !== "none" && fmt !== "packed") {
    // We accept only self-attestation-free ("none") and packed
    // self-attestation. Anything else (android-key, TPM, …)
    // would need certificate-chain verification we do not implement —
    // rejecting it is safer than trusting it unchecked.
    throw new PasskeyError("UNSUPPORTED_ATTESTATION", `Attestation format "${String(fmt)}" is not supported`);
  }

  const parsed = parseAuthData(authDataRaw, true);
  checkRpIdHash(parsed.rpIdHash, rpId);
  checkUserPresent(parsed.flags);
  if (!parsed.credentialId || !parsed.coseKey) {
    throw new PasskeyError("BAD_AUTH_DATA", "No credential in authenticator data");
  }
  const credentialId = parsed.credentialId;
  if (credentialId !== response.id || credentialId !== response.rawId) {
    throw new PasskeyError("CREDENTIAL_ID_MISMATCH", "Credential ID does not match the response");
  }
  const jwk = coseKeyToJwk(parsed.coseKey);

  if (fmt === "packed") {
    const alg = attStmt.get("alg");
    const sig = attStmt.get("sig");
    if (attStmt.has("x5c")) {
      throw new PasskeyError("UNSUPPORTED_ATTESTATION", "Packed attestation with a certificate chain is not supported (self-attestation only)");
    }
    const coseAlg = parsed.coseKey.get(3);
    if (alg !== coseAlg) {
      throw new PasskeyError("BAD_ATTESTATION", "Packed attestation alg does not match the credential key alg");
    }
    if (!(sig instanceof Buffer)) throw new PasskeyError("BAD_ATTESTATION", "Packed attestation is missing its signature");
    const signed = Buffer.concat([authDataRaw, createHash("sha256").update(clientDataBytes).digest()]);
    if (!verifySignature(jwk, signed, sig)) {
      throw new PasskeyError("BAD_ATTESTATION", "Packed self-attestation signature is invalid");
    }
  } else if (attStmt.size !== 0) {
    throw new PasskeyError("BAD_ATTESTATION", 'Attestation format "none" must carry an empty attStmt');
  }

  let existing = await stores.passkeys.get(credentialId);
  if (existing && existing.identityId !== identity) {
    throw new PasskeyError("CREDENTIAL_TAKEN", "This passkey is already registered to another identity");
  }
  if (existing && !(await stores.passkeys.isLinked(existing))) {
    // A leftover of an earlier unlink: start over with the key that
    // was just presented instead of reviving the old one.
    await stores.passkeys.delete(credentialId);
    existing = null;
  }
  if (!existing) {
    const transports = Array.isArray(response.response.transports)
      ? response.response.transports.filter((t): t is string => typeof t === "string")
      : [];
    await stores.passkeys.save({
      credentialId,
      identityId: identity,
      publicKeyJwk: jwk,
      signCount: parsed.signCount,
      transports,
      aaguid: parsed.aaguid,
    });
    return { credentialId, transports, aaguid: parsed.aaguid };
  }
  return { credentialId, transports: existing.transports ?? [], aaguid: existing.aaguid };
}

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */

export interface AuthenticationOptions {
  challenge: string;
  rpId: string;
  allowCredentials: { type: "public-key"; id: string; transports?: string[] }[];
  timeout: number;
  userVerification: "preferred";
}

export async function authenticationOptions(
  identityId: string | null | undefined,
  host: string | null | undefined,
  stores: PasskeyStores = defaultStores(),
): Promise<AuthenticationOptions> {
  const rpId = rpIdForHost(host);
  const identity = identityId == null ? null : normalizeIdentityId(identityId);
  const { challenge } = await stores.challenges.create(identity, "authentication");
  const creds = identity ? await stores.passkeys.list(identity) : [];
  return {
    challenge,
    rpId,
    // Empty allowCredentials = discoverable (resident-key) login: the
    // authenticator picks the credential and reports its userHandle.
    allowCredentials: creds.map((cred) => ({
      type: "public-key" as const,
      id: cred.credentialId,
      ...(cred.transports ? { transports: cred.transports as AuthenticatorTransport[] } : {}),
    })),
    timeout: PASSKEY_TIMEOUT_MS,
    userVerification: "preferred",
  };
}

export async function verifyAuthentication(
  challenge: string,
  response: AuthenticationResponseJson,
  host: string | null | undefined,
  expectedIdentityId?: string | null,
  stores: PasskeyStores = defaultStores(),
): Promise<{ identityId: string; credentialId: string }> {
  const rpId = rpIdForHost(host);
  const expectedIdentity = expectedIdentityId ? normalizeIdentityId(expectedIdentityId) : null;
  if (response.type !== "public-key") throw new PasskeyError("BAD_RESPONSE", "Not a public-key credential");
  const consumed = await stores.challenges.consume(challenge, "authentication");
  if (!consumed.ok) {
    throw new PasskeyError("CHALLENGE_INVALID", "Challenge expired, already used, or never issued");
  }
  const boundIdentity = consumed.identityId;
  if (expectedIdentity && boundIdentity && boundIdentity !== expectedIdentity) {
    throw new PasskeyError("CHALLENGE_MISMATCH", "Challenge was issued for a different identity");
  }
  const clientDataBytes = parseClientData(response.response.clientDataJSON, "webauthn.get", challenge, rpId);

  const credentialId = response.id;
  if (credentialId !== response.rawId) {
    throw new PasskeyError("CREDENTIAL_ID_MISMATCH", "Credential ID does not match the response");
  }
  const stored = await stores.passkeys.get(credentialId);
  if (!stored || !(await stores.passkeys.isLinked(stored))) {
    throw new PasskeyError("UNKNOWN_CREDENTIAL", "This passkey is not registered");
  }
  if (expectedIdentity && stored.identityId !== expectedIdentity) {
    throw new PasskeyError("WRONG_IDENTITY", "This passkey belongs to a different identity");
  }
  if (boundIdentity && stored.identityId !== boundIdentity) {
    throw new PasskeyError("WRONG_IDENTITY", "This passkey belongs to a different identity");
  }
  // Discoverable login: the authenticator reports who the credential
  // belongs to; it must agree with the stored owner.
  if (response.response.userHandle) {
    let handleIdentity: string;
    try {
      handleIdentity = normalizeIdentityId(b64urlDecode(response.response.userHandle).toString("utf8"));
    } catch {
      throw new PasskeyError("BAD_USER_HANDLE", "userHandle is not valid base64url");
    }
    if (handleIdentity !== stored.identityId) {
      throw new PasskeyError("WRONG_IDENTITY", "userHandle does not match the passkey owner");
    }
  }

  let authData: Buffer;
  let signature: Buffer;
  try {
    authData = b64urlDecode(response.response.authenticatorData);
    signature = b64urlDecode(response.response.signature);
  } catch (error) {
    if (error instanceof PasskeyError) throw error;
    throw new PasskeyError("BAD_ENCODING", "Authenticator data or signature is not valid base64url");
  }
  const parsed = parseAuthData(authData, false);
  checkRpIdHash(parsed.rpIdHash, rpId);
  checkUserPresent(parsed.flags);
  // userVerification was requested as "preferred", not "required", so
  // the UV flag (0x04) is accepted but not demanded. A future
  // "required" policy would reject here when the flag is absent.
  const signed = Buffer.concat([authData, createHash("sha256").update(clientDataBytes).digest()]);
  if (!verifySignature(stored.publicKeyJwk, signed, signature)) {
    throw new PasskeyError("BAD_SIGNATURE", "Assertion signature is invalid");
  }

  // Counter: a stored counter that does not advance (and is not 0,
  // which means "untracked") signals a cloned authenticator.
  const newCount = parsed.signCount;
  if (newCount !== 0 && stored.signCount !== 0 && newCount <= stored.signCount) {
    throw new PasskeyError("COUNTER_REPLAY", "Signature counter did not advance — possible cloned authenticator");
  }
  if (newCount > stored.signCount) {
    await stores.passkeys.updateCounter(credentialId, newCount);
  } else {
    // Counter 0 (untracked authenticator): still record the use.
    await stores.passkeys.updateCounter(credentialId, stored.signCount);
  }
  return { identityId: stored.identityId, credentialId };
}

/* ------------------------------------------------------------------ */
/* Listing / deletion                                                  */
/* ------------------------------------------------------------------ */

export interface ListedPasskey {
  // Masked credential id (first 6 … last 4 chars). This is the only
  // identifier the client ever sees: it is both the display id and
  // the delete key — the full credential id never leaves the server
  // in a list response (P2-9, 2026-12-20). The delete route resolves
  // it back to the stored row server-side.
  id: string;
  createdAt: string;
  lastUsedAt: string | null;
  transports: string[] | null;
  aaguid: string | null;
}

export function maskCredentialId(credentialId: string): string {
  // Short case preserved: ids of 12 chars or fewer show only the
  // first 4 chars (unlike maskAddress, which returns null).
  if (credentialId.length <= 12) return `${credentialId.slice(0, 4)}…`;
  return maskMiddle(credentialId, 6, 4);
}

export async function listPasskeys(identityId: string, stores: PasskeyStores = defaultStores()): Promise<ListedPasskey[]> {
  const rows = await stores.passkeys.list(normalizeIdentityId(identityId));
  return rows.map((row) => ({
    id: maskCredentialId(row.credentialId),
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    transports: row.transports,
    aaguid: row.aaguid,
  }));
}

/**
 * Remaining login methods for an identity, used to refuse deleting
 * the last one. The count is: passkeys + wallet sign-in (a
 * v2_users row — every identity created through wallet sign-in
 * has one) + a linked Google account (a v2_linked_accounts row
 * with provider "google"). Passkey rows in v2_linked_accounts
 * are NOT counted again — they are the same passkeys counted
 * above. A passkey is therefore always an *additional* method in
 * practice; the refusal only fires if the wallet row is somehow
 * gone, which would strand the account.
 */
async function remainingLoginMethods(identityId: string, stores: PasskeyStores): Promise<number> {
  const passkeys = await stores.passkeys.count(identityId);
  let wallet = 0;
  const db = getDb();
  if (db) {
    try {
      await ensureSchema(db);
      const { rows } = await db.query("SELECT 1 FROM v2_users WHERE address = $1", [identityId]);
      wallet = rows.length > 0 ? 1 : 0;
    } catch {
      wallet = 0;
    }
  } else {
    // No DB (dev/test): the identity could only have been created by
    // a wallet sign-in, so the wallet method is assumed present.
    wallet = 1;
  }
  // OBS-C1 aggravant: a Google-only identity has no v2_users row
  // (the lookup above keys on the identity id, never a wallet
  // address), so without this its single passkey looked like the
  // last login method and delete always refused with
  // LAST_LOGIN_METHOD. A linked Google account is a real way back
  // in, so it counts as one method. Same for a wallet linked to
  // the identity: the v2_users lookup above keys on the identity
  // id, so a linked wallet never counted either. Fail-closed: any
  // lookup error counts 0, keeping the old refusal instead of
  // risking a stranded account. linkedWallet only counts when the
  // v2_users row did not already count the wallet, so one wallet
  // is never counted twice.
  let google = 0;
  let linkedWallet = 0;
  try {
    const linked = await listLinkedAccounts(identityId);
    google = linked.some((account) => account.provider === "google") ? 1 : 0;
    linkedWallet = wallet === 0 && linked.some((account) => account.provider === "wallet") ? 1 : 0;
  } catch {
    google = 0;
    linkedWallet = 0;
  }
  return passkeys + wallet + google + linkedWallet;
}

/**
 * Deletes a passkey by its *masked* id — the `id` the list returns.
 * The full credential id never reaches the client (P2-9), so the
 * masked id is resolved back to the stored row server-side, scoped
 * to this identity's own passkeys. A real credential id keeps 6
 * leading + 4 trailing base64url chars in the mask (~60 bits), so
 * two keys of one identity sharing a mask is not expected — but the
 * lookup never guesses: an ambiguous mask is refused instead of
 * deleting the wrong key.
 */
export async function deletePasskey(
  identityId: string,
  maskedId: string,
  stores: PasskeyStores = defaultStores(),
): Promise<{ deleted: boolean }> {
  const identity = normalizeIdentityId(identityId);
  const rows = await stores.passkeys.list(identity);
  const matches = rows.filter((row) => maskCredentialId(row.credentialId) === maskedId);
  if (matches.length === 0) throw new PasskeyError("NOT_FOUND", "Passkey not found");
  if (matches.length > 1) {
    throw new PasskeyError(
      "AMBIGUOUS_ID",
      "More than one passkey matches this id. Contact support to remove it.",
    );
  }
  const stored = matches[0];
  if (stored.identityId !== identity) {
    throw new PasskeyError("NOT_OWNER", "This passkey belongs to a different identity");
  }
  const remaining = await remainingLoginMethods(identity, stores);
  if (remaining <= 1) {
    throw new PasskeyError(
      "LAST_LOGIN_METHOD",
      "This is your last login method. Add another sign-in method before removing it.",
    );
  }
  const deleted = await stores.passkeys.delete(stored.credentialId);
  return { deleted };
}
