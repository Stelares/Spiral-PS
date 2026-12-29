declare module "snarkjs" {
  export const groth16: {
    fullProve(
      input: Record<string, unknown>,
      wasmPath: string,
      zkeyPath: string,
      logger?: unknown,
      witnessOptions?: unknown,
      proverOptions?: { singleThread?: boolean },
    ): Promise<{ proof: unknown; publicSignals: string[] }>;
    verify(vk: unknown, publicSignals: unknown, proof: unknown): Promise<boolean>;
  };
}

declare module "circomlibjs" {
  export function buildPoseidon(): Promise<
    ((inputs: bigint[]) => Uint8Array) & {
      F: { toString: (x: Uint8Array) => string };
    }
  >;
}

declare module "ffjavascript" {
  export const Scalar: {
    toRprLE(buff: Uint8Array, offset: number, value: bigint, n8: number): void;
  };
  export const utils: {
    unstringifyBigInts(o: unknown): unknown;
  };
  export function getCurveFromName(
    name: string,
    options?: { singleThread?: boolean },
  ): Promise<unknown>;
}
