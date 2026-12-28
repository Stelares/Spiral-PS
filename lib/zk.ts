import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Scalar, getCurveFromName, utils } from "ffjavascript";
import { buildPoseidon } from "circomlibjs";
import { sha256Hex } from "./crypto";
import { composeScopedAudience } from "./zk-audience";

/**
 * Numeric score band (0 = below 50, 1 = 50–74, 2 = 75–100).
 * Canonical implementation lives in lib/score.ts (DUP-A2: the 0.5 /
 * 0.75 edges are the Verified Human thresholds); re-exported here so
 * existing importers (app/api/zk/commitment/route.ts) keep working.
 */
export { scoreBandIndex } from "./score";

/** bn128 scalar field prime. */
export const FIELD_PRIME = BigInt(
  "21888242871839275222246405745257275088548364400416034343698204186575808495617",
);

export const ZK_COMMITMENT_TTL_DAYS = 30;
/** Threshold band for "Verified Human" (score >= 50). */
export const ZK_VERIFIED_THRESHOLD_BAND = 1;

const FIELD_RE = /^(0|[1-9][0-9]{0,76})$/;

export function isFieldElement(value: unknown): value is string {
  if (typeof value !== "string" || !FIELD_RE.test(value)) return false;
  try {
    const n = BigInt(value);
    return n >= 0n && n < FIELD_PRIME;
  } catch {
    return false;
  }
}

export function hashToField(input: string): string {
  const digest = createHash("sha256").update(input, "utf8").digest();
  return (BigInt(`0x${digest.toString("hex")}`) % FIELD_PRIME).toString();
}

/** The audience (community/platform id) as a circuit field element. */
export function audienceToField(audience: string): string {
  return hashToField(`spiral-id-zk-audience-v1\n${audience}`);
}

/** A fresh random secret for a ZK commitment (31 bytes, < 2^248). */
export function randomZkSecret(): string {
  return BigInt(`0x${randomBytes(31).toString("hex")}`).toString();
}

type Poseidon = (inputs: bigint[]) => Uint8Array;
let poseidonPromise: Promise<{ poseidon: Poseidon; F: { toString: (x: Uint8Array) => string } }> | null = null;

async function getPoseidon() {
  poseidonPromise ??= (async () => {
    const poseidon = (await buildPoseidon()) as unknown as Poseidon & {
      F: { toString: (x: Uint8Array) => string };
    };
    return { poseidon, F: poseidon.F };
  })();
  return poseidonPromise;
}

/** commitment = Poseidon(secret, band). Must match the circuit exactly.
 * Validates inputs first: a malformed secret or an out-of-range band
 * throws a clear error instead of a raw BigInt failure deep in
 * Poseidon. Valid inputs behave exactly as before. */
export async function computeCommitment(secret: string, band: number): Promise<string> {
  if (!isFieldElement(secret)) {
    throw new Error("secret must be a bn128 field element");
  }
  if (!Number.isInteger(band) || band < 0 || band > 2) {
    throw new Error("band must be 0, 1 or 2");
  }
  const { poseidon, F } = await getPoseidon();
  return F.toString(poseidon([BigInt(secret), BigInt(band)]));
}

/** nullifier = Poseidon(secret, audienceField). Must match the circuit. */
export async function computeNullifier(secret: string, audience: string): Promise<string> {
  if (!isFieldElement(secret)) {
    throw new Error("secret must be a bn128 field element");
  }
  if (typeof audience !== "string" || audience.length === 0) {
    throw new Error("audience must be a non-empty string");
  }
  const { poseidon, F } = await getPoseidon();
  return F.toString(poseidon([BigInt(secret), BigInt(audienceToField(audience))]));
}

/**
 * Per-app / per-action nullifier (Semaphore / World ID style).
 * NO circuit change: the scoped audience is composed as
 * `<appId>.<actionId>` (lib/zk-audience.ts) and the nullifier is
 * derived through the EXISTING computeNullifier — same Poseidon,
 * same audience hashing, same domain separator. A different app
 * or action gives a different nullifier for the same secret, so a
 * proof recorded for one app+action cannot be replayed for
 * another; the composed audience is stored verbatim in
 * v2_zk_nullifiers.audience by /api/zk/verify, unchanged.
 */
export async function computeScopedNullifier(
  secret: string,
  appId: string,
  actionId: string,
): Promise<{ nullifier: string; audience: string }> {
  const audience = composeScopedAudience(appId, actionId);
  return { nullifier: await computeNullifier(secret, audience), audience };
}

/**
 * In-memory first-write-wins nullifier store. It mirrors the
 * production rule exactly — `INSERT INTO v2_zk_nullifiers ...
 * ON CONFLICT DO NOTHING` (app/api/zk/verify/route.ts), where the
 * INSERT itself is the replay check — so replay semantics are
 * testable without a live DB (scripts/test-nullifier.ts). This is
 * a TEST AND TOOLING helper, never a production store: a process
 * restart would forget every nullifier, which is why production
 * uses Postgres. `record` returns true on first use, false when
 * the hash was already recorded.
 */
export interface NullifierReplayStore {
  record(nullifierHashValue: string): boolean;
  has(nullifierHashValue: string): boolean;
  readonly size: number;
}

export function createNullifierReplayStore(): NullifierReplayStore {
  const seen = new Set<string>();
  return {
    record(nullifierHashValue: string): boolean {
      if (seen.has(nullifierHashValue)) return false;
      seen.add(nullifierHashValue);
      return true;
    },
    has(nullifierHashValue: string): boolean {
      return seen.has(nullifierHashValue);
    },
    get size(): number {
      return seen.size;
    },
  };
}

export interface ZkProof {
  pi_a: [string, string, string];
  pi_b: [[string, string], [string, string], [string, string]];
  pi_c: [string, string, string];
  protocol: "groth16";
  curve: "bn128";
}

/** Public signals in circuit order: [commitment, nullifier, thresholdBand, audience]. */
export type ZkPublicSignals = [string, string, string, string];

let vkeyCache: unknown = null;

export function zkVerificationKey(): unknown {
  if (!vkeyCache) {
    const path = fileURLToPath(new URL("./zk-vkey.json", import.meta.url));
    vkeyCache = JSON.parse(readFileSync(path, "utf8"));
  }
  return vkeyCache;
}

/**
 * The verification key with all JSON decimal strings converted to
 * BigInts (what ffjavascript's fromObject needs), cached once.
 * verifyZkProof used to run utils.unstringifyBigInts() on every call
 * — same bytes, same result, paid on every verification.
 */
let vkeyBigCache: {
  IC: unknown[];
  vk_alpha_1: unknown;
  vk_beta_2: unknown;
  vk_gamma_2: unknown;
  vk_delta_2: unknown;
} | null = null;

function zkVerificationKeyBig() {
  vkeyBigCache ??= utils.unstringifyBigInts(zkVerificationKey()) as {
    IC: unknown[];
    vk_alpha_1: unknown;
    vk_beta_2: unknown;
    vk_gamma_2: unknown;
    vk_delta_2: unknown;
  };
  return vkeyBigCache;
}

/**
 * Minimal ffjavascript bn128 surface used by the verifier below.
 * Points are opaque Uint8Array buffers produced by fromObject().
 */
interface FfGroup {
  F: { n8: number };
  fromObject(o: unknown): Uint8Array;
  add(a: unknown, b: unknown): unknown;
  neg(a: unknown): unknown;
  isValid(p: unknown): boolean;
  isZero(p: unknown): boolean;
  timesScalar(p: unknown, s: bigint): unknown;
  multiExpAffine(points: Uint8Array, scalars: Uint8Array): Promise<unknown>;
}

interface FfCurve {
  q: bigint;
  r: bigint;
  G1: FfGroup;
  G2: FfGroup;
  Fr: { n8: number };
  pairingEq(...args: unknown[]): Promise<boolean>;
}

/**
 * Single-threaded bn128 curve, built once and cached.
 *
 * WHY NOT snarkjs groth16.verify: it builds the curve multi-threaded,
 * which spawns `web-worker` Workers. That works on a normal server but
 * hangs forever inside a Vercel serverless function (observed:
 * POST /api/zk/verify timed out at 300s in production, 4 times, while
 * the same code verified in ~40ms locally). Single-threaded mode runs
 * the same WASM curve code inline with no workers. The verification
 * math below is the standard Groth16 check (same as snarkjs's
 * groth16_verify.js), including its strict point-validity rules.
 */
let curvePromise: Promise<FfCurve> | null = null;

function getCurve(): Promise<FfCurve> {
  curvePromise ??= getCurveFromName("bn128", {
    singleThread: true,
  }) as Promise<FfCurve>;
  return curvePromise;
}

/**
 * Curve-parsed verification-key points, built once per process.
 * fromObject() on the same vkey bytes returns the same points every
 * time, so parsing IC[0..4] + alpha/beta/gamma/delta on every verify
 * was pure repeat work. The curve itself is a cached singleton
 * (getCurve), so these parsed points stay valid for the process
 * lifetime. No security change: identical points, identical pairing
 * check — only the parse is skipped.
 */
let preparedVkeyCache: {
  IC0: unknown;
  IC: Uint8Array;
  vk_alpha_1: unknown;
  vk_beta_2: unknown;
  vk_gamma_2: unknown;
  vk_delta_2: unknown;
} | null = null;

function preparedVkey(curve: FfCurve, vk: ReturnType<typeof zkVerificationKeyBig>, nSignals: number) {
  if (!preparedVkeyCache) {
    const IC = new Uint8Array(curve.G1.F.n8 * 2 * nSignals);
    for (let i = 0; i < nSignals; i++) {
      IC.set(curve.G1.fromObject(vk.IC[i + 1]), i * curve.G1.F.n8 * 2);
    }
    preparedVkeyCache = {
      IC0: curve.G1.fromObject(vk.IC[0]),
      IC,
      vk_alpha_1: curve.G1.fromObject(vk.vk_alpha_1),
      vk_beta_2: curve.G2.fromObject(vk.vk_beta_2),
      vk_gamma_2: curve.G2.fromObject(vk.vk_gamma_2),
      vk_delta_2: curve.G2.fromObject(vk.vk_delta_2),
    };
  }
  return preparedVkeyCache;
}

/** Strict point-validity check, mirroring snarkjs proof_validation.js.
 *  Returns the parsed curve point on success, null on any invalid
 *  input — so callers parse each proof point exactly once instead of
 *  validating (fromObject) and then parsing it again. */
function parseValidPoint(curve: FfCurve, G: FfGroup, P: unknown): Uint8Array | null {
  if (!Array.isArray(P) || P.length !== 3) return null;
  const nCoefs = G === curve.G2 ? 2 : 1;
  const coords: bigint[][] = [];
  for (let i = 0; i < 3; i++) {
    const coefs = nCoefs === 1 ? [P[i]] : P[i];
    if (!Array.isArray(coefs) || coefs.length !== nCoefs) return null;
    const ints: bigint[] = [];
    for (const c of coefs) {
      if (typeof c !== "string" && typeof c !== "bigint") return null;
      let v: bigint;
      try {
        v = BigInt(c);
      } catch {
        return null;
      }
      if (v < 0n || v >= curve.q) return null;
      ints.push(v);
    }
    coords.push(ints);
  }
  const [x, y, z] = coords;
  const isZero = (a: bigint[]) => a.every((v) => v === 0n);
  const isOne = (a: bigint[]) => a[0] === 1n && a.slice(1).every((v) => v === 0n);
  // Point at infinity: [0, 1, 0].
  if (isZero(z)) return isZero(x) && isOne(y) ? G.fromObject(P) : null;
  if (!isOne(z)) return null;
  const point = G.fromObject(P);
  if (!G.isValid(point)) return null;
  // Must be in the subgroup of order r.
  return G.isZero(G.timesScalar(point, curve.r)) ? point : null;
}

/**
 * Verifies a Groth16 proof against the published verification key.
 * Returns false (never throws) on any malformed input.
 *
 * Fail-closed shape checks, before any pairing work:
 * - proof must claim protocol "groth16" / curve "bn128" (the only
 *   proving system this circuit was set up with);
 * - exactly 4 public signals, each a bn128 field element;
 * - thresholdBand must be 1 or 2: 0 would make the statement
 *   trivial (any band qualifies) and 3+ is outside the circuit's
 *   range check, so no valid proof can carry it. A valid proof
 *   always has threshold 1 or 2, so this rejects nothing real.
 */
export async function verifyZkProof(proof: unknown, publicSignals: unknown): Promise<boolean> {
  try {
    if (!proof || typeof proof !== "object") return false;
    if (!Array.isArray(publicSignals) || publicSignals.length !== 4) return false;
    if (!publicSignals.every(isFieldElement)) return false;
    const threshold = BigInt(publicSignals[2] as string);
    if (threshold < 1n || threshold > 2n) return false;
    const p = proof as ZkProof;
    if (p.protocol !== "groth16" || p.curve !== "bn128") return false;
    // snarkjs unstringifies first: fromObject() needs BigInts, not
    // the JSON decimal strings. Passing strings silently produces
    // wrong points (and a valid proof fails to verify).
    const vk = zkVerificationKeyBig();
    const pBig = utils.unstringifyBigInts(p) as ZkProof;
    if (!Array.isArray(vk.IC) || vk.IC.length - 1 !== publicSignals.length) return false;
    const curve = await getCurve();
    const signals = (publicSignals as string[]).map((s) => BigInt(s));
    if (!signals.every((s) => s >= 0n && s < curve.r)) return false;
    // Each proof point is parsed exactly once here and reused below
    // (the old code validated with fromObject, then parsed again).
    const pi_a = parseValidPoint(curve, curve.G1, pBig.pi_a);
    const pi_b = parseValidPoint(curve, curve.G2, pBig.pi_b);
    const pi_c = parseValidPoint(curve, curve.G1, pBig.pi_c);
    if (!pi_a || !pi_b || !pi_c) return false;
    // cpub = IC[0] + sum(signals[i] * IC[i+1]); the IC points are
    // parsed once per process (preparedVkey), not once per verify.
    const prepared = preparedVkey(curve, vk, signals.length);
    const w = new Uint8Array(curve.Fr.n8 * signals.length);
    for (let i = 0; i < signals.length; i++) {
      Scalar.toRprLE(w, curve.Fr.n8 * i, signals[i], curve.Fr.n8);
    }
    let cpub = await curve.G1.multiExpAffine(prepared.IC, w);
    cpub = curve.G1.add(cpub, prepared.IC0);
    // e(-pi_a, pi_b) * e(cpub, gamma) * e(pi_c, delta) * e(alpha, beta) == 1
    return await curve.pairingEq(
      curve.G1.neg(pi_a),
      pi_b,
      cpub,
      prepared.vk_gamma_2,
      pi_c,
      prepared.vk_delta_2,
      prepared.vk_alpha_1,
      prepared.vk_beta_2,
    );
  } catch {
    return false;
  }
}

export function nullifierHash(nullifier: string): string {
  // Prefix uses "\n", not ":", so sha256Hex (not sha256Scoped) here.
  return sha256Hex(`spiral-id-zk-nullifier-v1\n${nullifier}`);
}

export function passHash(passId: string): string {
  // Prefix uses "\n", not ":", so sha256Hex (not sha256Scoped) here.
  return sha256Hex(`spiral-id-zk-pass-v1\n${passId}`);
}
