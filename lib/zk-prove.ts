/**
 * Browser-side ZK proving for Spiral ID (Groth16, bn128).
 *
 * Everything here runs on the user's device: the secret never leaves
 * the browser. snarkjs and circomlibjs are loaded lazily (dynamic
 * import) so the dashboard bundle stays small until the user actually
 * proves something.
 *
 * The commitment/nullifier math must match lib/zk.ts and the circuit
 * exactly: Poseidon(secret, band) and Poseidon(secret, audienceField),
 * with audienceField = SHA-256("spiral-id-zk-audience-v1\n" + audience)
 * mod the bn128 field prime.
 */
import { bytesToHex } from "./hex";
import { composeScopedAudience } from "./zk-audience";
/** Numeric score band (0 = below 50, 1 = 50–74, 2 = 75–100). Mirrors
 *  scoreBandIndex in lib/zk.ts — kept separate because this module
 *  runs in the browser and must not import node-only code. */
export function scoreBandIndex(score: number): 0 | 1 | 2 {
  if (score >= 0.75) return 2;
  if (score >= 0.5) return 1;
  return 0;
}

const FIELD_PRIME = BigInt(
  "21888242871839275222246405745257275088548364400416034343698204186575808495617",
);
/**
 * Version of the proving artifacts (wasm + zkey). The URLs carry
 * `?v=<n>` so the files can be served with immutable caching: a new
 * trusted-setup ceremony ships new artifacts, and bumping this
 * number is what busts every cache (HTTP, service worker). Bump it
 * whenever circuits/build or public/zk artifacts are regenerated.
 */
export const ZK_ARTIFACT_VERSION = 1;
export const ZK_WASM_URL = `/zk/spiral-human.wasm?v=${ZK_ARTIFACT_VERSION}`;
export const ZK_ZKEY_URL = `/zk/spiral-human.zkey?v=${ZK_ARTIFACT_VERSION}`;

/**
 * How long proveHuman() waits for the Groth16 prover before giving
 * up with a `proof-timeout` error. Proving takes a few seconds on a
 * normal device (target < 10 s); past 60 s something is wrong
 * (stuck download, throttled tab, struggling device). The timeout
 * only rejects the promise the caller awaits — the underlying
 * fullProve keeps running in the background and its result is
 * discarded, so a slow-but-working prove surfaces as a timeout
 * instead of hanging the dashboard forever.
 */
export const ZK_PROVE_TIMEOUT_MS = 60_000;

/**
 * A proving failure the dashboard can explain to the user, instead
 * of surfacing snarkjs's raw message. `code` is the stable part
 * (the dashboard maps it to a localized string); `message` stays
 * English and developer-readable, and the original error rides
 * along as `cause` for debugging. Codes:
 * - `missing-secret`: no secret was supplied (nothing to prove with).
 * - `invalid-input`: secret/band/threshold/audience failed validation.
 * - `artifact-load`: snarkjs or the wasm/zkey could not be loaded
 *   (offline, bad connection, blocked download).
 * - `proof-timeout`: proving ran past ZK_PROVE_TIMEOUT_MS.
 * - `proof-failed`: anything else (e.g. the circuit rejected the
 *   inputs — band below threshold — or the prover crashed).
 */
export type ZkProveErrorCode =
  | "missing-secret"
  | "invalid-input"
  | "artifact-load"
  | "proof-timeout"
  | "proof-failed";

export class ZkProveError extends Error {
  readonly code: ZkProveErrorCode;
  constructor(code: ZkProveErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ZkProveError";
    this.code = code;
  }
}

/** Browser copy of lib/zk.ts's isFieldElement: this module runs in
 *  the browser and must not import node-only code, so the check is
 *  duplicated here — the two must stay in sync. */
function isFieldElementString(value: unknown): value is string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,76})$/.test(value)) return false;
  try {
    const n = BigInt(value);
    return n >= 0n && n < FIELD_PRIME;
  } catch {
    return false;
  }
}

/**
 * Warm the proving artifacts + snarkjs in the background (fire and
 * forget, never throws). Called after a commitment is registered —
 * the user is about to prove next, so the 2.2 MB download + module
 * load happen while they read the notice instead of on the prove
 * click. Everything lands in the HTTP/service-worker cache, so the
 * later proveHuman() call reuses it. Safe to call repeatedly: the
 * work runs at most once per page load.
 */
let preloadPromise: Promise<void> | null = null;
export function preloadZkArtifacts(): Promise<void> {
  preloadPromise ??= (async () => {
    try {
      await Promise.all([
        fetch(ZK_WASM_URL).then((r) => r.arrayBuffer()).catch(() => undefined),
        fetch(ZK_ZKEY_URL).then((r) => r.arrayBuffer()).catch(() => undefined),
        import("snarkjs").catch(() => undefined),
      ]);
    } catch {
      // Preload is best-effort: proveHuman() loads the same files
      // on demand and surfaces a real error there if they fail.
    }
  })();
  return preloadPromise;
}

export const ZK_SECRET_STORAGE_KEY = "spiral-zk-secret-v1";

export async function zkHashToField(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  const hex = bytesToHex(new Uint8Array(digest));
  return (BigInt(`0x${hex}`) % FIELD_PRIME).toString();
}

export async function audienceToFieldAsync(audience: string): Promise<string> {
  return zkHashToField(`spiral-id-zk-audience-v1\n${audience}`);
}

export function randomZkSecret(): string {
  const bytes = new Uint8Array(31);
  crypto.getRandomValues(bytes);
  const hex = bytesToHex(bytes);
  return BigInt(`0x${hex}`).toString();
}

type PoseidonFn = (inputs: bigint[]) => Uint8Array;

let poseidonPromise: Promise<{ fn: PoseidonFn; toString: (x: Uint8Array) => string }> | null = null;

async function getPoseidon() {
  poseidonPromise ??= (async () => {
    const { buildPoseidon } = await import("circomlibjs");
    const poseidon = (await buildPoseidon()) as unknown as PoseidonFn & {
      F: { toString: (x: Uint8Array) => string };
    };
    return { fn: poseidon, toString: poseidon.F.toString };
  })();
  return poseidonPromise;
}

export async function computeCommitment(secret: string, band: number): Promise<string> {
  if (!isFieldElementString(secret)) {
    throw new Error("secret must be a bn128 field element");
  }
  if (!Number.isInteger(band) || band < 0 || band > 2) {
    throw new Error("band must be 0, 1 or 2");
  }
  const { fn, toString } = await getPoseidon();
  return toString(fn([BigInt(secret), BigInt(band)]));
}

export async function computeNullifier(secret: string, audience: string): Promise<string> {
  if (!isFieldElementString(secret)) {
    throw new Error("secret must be a bn128 field element");
  }
  if (typeof audience !== "string" || audience.length === 0) {
    throw new Error("audience must be a non-empty string");
  }
  const { fn, toString } = await getPoseidon();
  return toString(fn([BigInt(secret), BigInt(await audienceToFieldAsync(audience))]));
}

/**
 * Browser-side per-app / per-action nullifier. Same rule as the
 * server helper in lib/zk.ts: compose `<appId>.<actionId>` and
 * derive through the existing computeNullifier — the secret never
 * leaves the browser, and there is deliberately NO server-side
 * derive endpoint that takes a secret.
 */
export async function computeScopedNullifier(
  secret: string,
  appId: string,
  actionId: string,
): Promise<{ nullifier: string; audience: string }> {
  const audience = composeScopedAudience(appId, actionId);
  return { nullifier: await computeNullifier(secret, audience), audience };
}

export interface ZkProofResult {
  proof: unknown;
  publicSignals: [string, string, string, string];
}

/**
 * Runs the Groth16 prover in the browser. Takes a few seconds.
 *
 * Inputs are validated before any artifact is fetched, so a bad
 * secret or band fails fast with a coded error instead of a raw
 * snarkjs failure. Failures are reported as ZkProveError (see the
 * class above) so the dashboard can show a clear, localized
 * message per failure mode instead of the prover's raw error.
 *
 * Telemetry (audit 2026-12-28 §9): the wall-clock duration is
 * reported, anonymously, to POST /api/metrics/zk-proof — one
 * beacon with { ms, ok } and nothing else (no secret, no band, no
 * audience, no wallet). Fire-and-forget: a beacon failure never
 * changes the proof result, and the callers never await it.
 */
export async function proveHuman(
  secret: string,
  band: number,
  thresholdBand: number,
  audience: string,
): Promise<ZkProofResult> {
  const started = Date.now();
  try {
    if (!secret) {
      throw new ZkProveError("missing-secret", "No ZK secret — create a commitment first.");
    }
    if (!isFieldElementString(secret)) {
      throw new ZkProveError("invalid-input", "The ZK secret is not a valid field element.");
    }
    if (!Number.isInteger(band) || band < 0 || band > 2) {
      throw new ZkProveError("invalid-input", "band must be 0, 1 or 2.");
    }
    if (!Number.isInteger(thresholdBand) || thresholdBand < 0 || thresholdBand > 2) {
      throw new ZkProveError("invalid-input", "thresholdBand must be 0, 1 or 2.");
    }
    if (typeof audience !== "string" || audience.length === 0) {
      throw new ZkProveError("invalid-input", "audience must be a non-empty string.");
    }
    let groth16: (typeof import("snarkjs"))["groth16"];
    try {
      ({ groth16 } = await import("snarkjs"));
    } catch (error) {
      throw new ZkProveError("artifact-load", "Could not load the proving library.", { cause: error });
    }
    const audienceField = await audienceToFieldAsync(audience);
    const prove = groth16.fullProve(
      { secret, band, thresholdBand, audience: audienceField },
      ZK_WASM_URL,
      ZK_ZKEY_URL,
    );
    // If the timeout wins below, the background prove may still
    // reject later — swallow that so it never surfaces as an
    // unhandled rejection; its result is discarded either way.
    void prove.catch(() => undefined);
    // Watchdog: fullProve has no abort, so a hung download or a
    // throttled tab would otherwise hang the dashboard forever.
    // The race only rejects what the caller awaits; see
    // ZK_PROVE_TIMEOUT_MS for what happens to the background prove.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new ZkProveError("proof-timeout", "Proving took too long on this device.")),
        ZK_PROVE_TIMEOUT_MS,
      );
    });
    let result: { proof: unknown; publicSignals: unknown };
    try {
      result = await Promise.race([prove, timeout]);
    } catch (error) {
      if (error instanceof ZkProveError) throw error;
      throw classifyProveError(error);
    } finally {
      clearTimeout(timer);
    }
    const { proof, publicSignals } = result;
    reportProveLatency(Date.now() - started, true);
    return { proof, publicSignals: publicSignals as [string, string, string, string] };
  } catch (error) {
    reportProveLatency(Date.now() - started, false);
    if (error instanceof ZkProveError) throw error;
    throw classifyProveError(error);
  }
}

/**
 * Maps a raw proving failure to a ZkProveError code. Artifact
 * loads fail with fetch/FS errors (browser: "Failed to fetch";
 * Node/test: ENOENT) — those mean the wasm/zkey never arrived, not
 * that the proof was wrong. Everything else is a generic proving
 * failure (including the circuit rejecting the inputs).
 */
function classifyProveError(error: unknown): ZkProveError {
  const message = error instanceof Error ? error.message : String(error);
  if (/failed to fetch|network ?error|404|ENOENT|failed to load/i.test(message)) {
    return new ZkProveError(
      "artifact-load",
      "Could not load the proving files. Check your connection and try again.",
      { cause: error },
    );
  }
  return new ZkProveError("proof-failed", "Could not create the ZK proof.", { cause: error });
}

function reportProveLatency(ms: number, ok: boolean): void {
  try {
    if (typeof navigator === "undefined") return;
    const body = JSON.stringify({ ms: Math.round(ms), ok });
    if (typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/metrics/zk-proof", body);
    } else if (typeof fetch === "function") {
      void fetch("/api/metrics/zk-proof", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    // Telemetry must never break the proof flow.
  }
}
