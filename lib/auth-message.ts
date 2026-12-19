export function signInMessage(address: string, nonce: string): string {
  return [
    "spiralid.com wants you to sign in with your wallet.",
    "",
    "Prove you're human with Spiral ID. This signature does not move funds.",
    "",
    `Address: ${address}`,
    `Nonce: ${nonce}`,
  ].join("\n");
}

/** EIP-712 fallback for wallets that reject personal_sign formats.
 *  No chainId in the domain: signing must work on whatever network the
 *  wallet is currently on — verification never requires a network switch. */
export function signInTypedData(address: string, nonce: string) {
  return {
    domain: { name: "Spiral ID", version: "1" },
    types: {
      SignIn: [
        { name: "statement", type: "string" },
        { name: "address", type: "address" },
        { name: "nonce", type: "string" },
      ],
    },
    primaryType: "SignIn" as const,
    message: {
      statement: "Prove you're human with Spiral ID. This signature does not move funds.",
      address: address as `0x${string}`,
      nonce,
    },
  };
}
