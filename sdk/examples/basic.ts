// SPDX-License-Identifier: Apache-2.0
/**
 * Example: verify a public Spiral Pass.
 * No API key needed (60 req/min). Run: bun sdk/examples/basic.ts
 */
import { SpiralApiError, SpiralClient } from "../client";

const spiral = new SpiralClient({
  // Optional, 600 req/min — read from the environment, never hard-coded:
  apiKey: process.env.SPIRAL_API_KEY,
});

try {
  const pass = await spiral.verifyPass("demo");
  console.log(`Pass: ${pass.handle ?? pass.id}`);
  console.log(`Score: ${pass.score} / 100 — verifiedHuman: ${pass.verifiedHuman}`);
  console.log(`Method: ${pass.method}${pass.method === "social" ? ` (communityVerified: ${pass.communityVerified})` : ""}`);
  console.log(`URL: ${pass.passUrl}`);

  const wallet = await spiral.verifyWallet("0x742d35Cc6634C0532925a3b844Bc454e4438f44e");
  console.log(`Wallet ${wallet.address}: score ${wallet.score}, verifiedHuman: ${wallet.verifiedHuman}`);
} catch (error) {
  if (error instanceof SpiralApiError) {
    console.error(`Spiral API error [${error.code}]: ${error.message}`);
    process.exit(1);
  }
  throw error;
}
