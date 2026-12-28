import { NextResponse } from "next/server";
import { zkVerificationKey } from "@/lib/zk";

export const dynamic = "force-dynamic";

/**
 * Groth16 verification key for Spiral ID zero-knowledge proofs.
 * Public material only — anyone can verify a proof offline against
 * this key with snarkjs. See ZK-DESIGN.md for the trusted-setup caveat
 * (single-operator local ceremony; multi-party ceremony is the
 * production-grade next step).
 */
export async function GET() {
  return NextResponse.json(zkVerificationKey(), {
    headers: {
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
