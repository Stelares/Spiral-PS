// SPDX-License-Identifier: Apache-2.0
/**
 * Example: verify a signed credential offline (no API call).
 * The credential JWT comes from the holder — never hard-code one.
 * Run: SPIRAL_CREDENTIAL_JWT=<jwt> bun sdk/examples/verify-credential.ts
 */
import { verifyCredentialOffline } from "../credentials";

const token = process.env.SPIRAL_CREDENTIAL_JWT;
if (!token) {
  console.error("Set SPIRAL_CREDENTIAL_JWT to a credential JWT issued for your audience.");
  process.exit(1);
}

const audience = process.env.SPIRAL_AUDIENCE ?? "my-community";
try {
  const cred = await verifyCredentialOffline(token, audience);
  console.log(`Verified credential for audience "${cred.audience}"`);
  console.log(`verifiedHuman: ${cred.verifiedHuman}, scoreBand: ${cred.scoreBand}`);
  console.log(`Pseudonym (this audience only): ${cred.subject}`);
  console.log(`Expires: ${cred.expiresAt.toISOString()}`);
} catch (error) {
  console.error(`Credential rejected: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
