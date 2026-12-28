pragma circom 2.0.0;

include "poseidon.circom";
include "bitify.circom";

/**
 * Spiral ID — real zero-knowledge proof of humanity.
 *
 * The prover knows a random secret `secret` and a score band `band`
 * (0 = below 50, 1 = 50-74, 2 = 75-100) such that:
 *   commitment = Poseidon(secret, band)
 *   nullifier  = Poseidon(secret, audience)
 *   band >= thresholdBand
 *
 * Public inputs (what the verifier sees): commitment, nullifier,
 * thresholdBand, audience. The verifier learns NOTHING about `secret`
 * or the exact band — only that the band meets the threshold, that the
 * commitment is registered (checked off-circuit against the server
 * registry), and that this nullifier was never used for this audience
 * before (checked off-circuit, then recorded).
 *
 * The server never sees `secret`: the user computes the commitment in
 * the browser and the server only registers the commitment after the
 * wallet-signature verification + on-chain score check. The commitment
 * is unlinkable to the wallet, handle or pass id.
 *
 * Security notes (honest):
 * - Groth16 needs a per-circuit trusted setup. The proving/verification
 *   keys shipped here come from a single-operator local ceremony
 *   (see scripts/zk-setup.ts); the toxic waste was discarded, but a
 *   production-grade deployment wants a multi-party ceremony or a
 *   PLONK-style universal setup. Until then this is a real ZK proof
 *   with a documented setup caveat, not a ceremony-backed one.
 * - The server is still the score oracle: it attests the band when it
 *   registers the commitment. ZK hides *which* wallet/score, it does
 *   not remove trust in the issuer. That is stated on /trust and /docs.
 */

template SpiralHuman() {
    signal input secret;        // private
    signal input band;          // private: 0, 1 or 2
    signal input thresholdBand; // public: 0, 1 or 2
    signal input audience;      // public: field element, hash of audience id
    signal output commitment;
    signal output nullifier;

    // band in {0,1,2} (quadratic steps only — R1CS has no cubic terms)
    signal b1;
    b1 <== band * (band - 1);
    signal bandRange;
    bandRange <== b1 * (band - 2);
    bandRange === 0;

    // thresholdBand in {0,1,2} (public, but constrain anyway)
    signal t1;
    t1 <== thresholdBand * (thresholdBand - 1);
    signal thrRange;
    thrRange <== t1 * (thresholdBand - 2);
    thrRange === 0;

    // band >= thresholdBand: d = band - threshold in {0,1,2} and
    // d*(d-1)*(d-2) == 0 is implied by the two ranges above; the real
    // check is that band - threshold is 0, 1 or 2 AND not negative.
    // In the field, band - threshold is 0,1,2 for valid cases; for an
    // invalid case (band < threshold) it wraps to p-1 or p-2, which
    // fails the bit check below.
    signal diff;
    diff <== band - thresholdBand;
    // diff must fit in 2 bits (0..3); combined with band<=2 and
    // threshold>=0 this forces diff in {0,1,2}, i.e. band >= threshold.
    component diffBits = Num2Bits(2);
    diffBits.in <== diff;

    // commitment = Poseidon(secret, band)
    component cHash = Poseidon(2);
    cHash.inputs[0] <== secret;
    cHash.inputs[1] <== band;
    commitment <== cHash.out;

    // nullifier = Poseidon(secret, audience) — one per (secret, audience)
    component nHash = Poseidon(2);
    nHash.inputs[0] <== secret;
    nHash.inputs[1] <== audience;
    nullifier <== nHash.out;
}

component main { public [ thresholdBand, audience ] } = SpiralHuman();
