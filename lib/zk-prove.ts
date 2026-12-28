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
  const { fn, toString } = await getPoseidon();
  return toString(fn([BigInt(secret), BigInt(band)]));
}

export async function computeNullifier(secret: string, audience: string): Promise<string> {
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
    const { groth16 } = await import("snarkjs");
    const audienceField = await audienceToFieldAsync(audience);
    const { proof, publicSignals } = await groth16.fullProve(
      { secret, band, thresholdBand, audience: audienceField },
      ZK_WASM_URL,
      ZK_ZKEY_URL,
    );
    reportProveLatency(Date.now() - started, true);
    return { proof, publicSignals: publicSignals as [string, string, string, string] };
  } catch (error) {
    reportProveLatency(Date.now() - started, false);
    throw error;
  }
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
