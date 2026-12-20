/**
 * Brand copy kept in one place (U4). The slogan "no documents, no
 * biometrics" is the product's core promise and was written out in
 * ~20 places; a wording change should be one edit, not a grep.
 * Only the exact recurring phrases are centralized here — sentences
 * that wrap the slogan in different grammar stay inline, and the
 * constant is interpolated where the phrase sits inside a longer
 * sentence. Values are the final rendered text, unchanged.
 */

/** Lowercase mid-sentence form: "..., no documents, no biometrics." */
export const NO_DOCS_BIOMETRICS = "no documents, no biometrics";

/** Sentence-initial form: "No documents, no biometrics — ..." */
export const NO_DOCS_BIOMETRICS_CAP = "No documents, no biometrics";

/** "without ..." form used in descriptions: "proof of humanity without documents or biometrics." */
export const WITHOUT_DOCS_BIOMETRICS = "without documents or biometrics";

/** Longer form with the third promise: "no documents, no biometrics, no personal data." */
export const NO_DOCS_BIOMETRICS_PERSONAL = "no documents, no biometrics, no personal data";

/**
 * The honesty note shown under every sign-in method (C2): signing in
 * is not proof of humanity. Same sentence in the Google, passkey-login
 * and passkey-signup notes on /auth/sign-in.
 */
export const NOT_PROOF_OF_HUMAN =
  "It does NOT prove you are human — Verified Human needs a linked wallet with on-chain history, a fresh human check, and a wallet active 90+ days.";
