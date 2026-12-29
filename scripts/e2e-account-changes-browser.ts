/**
 * Adding and removing sign-in methods in a real Chrome: the warning
 * before unlinking, the "sign in again" prompt, coming back to the same
 * page, and the other devices being signed out.
 *
 * Needs a local server and a local database, so it is not in
 * scripts/run-ci-tests.ts. Same setup as scripts/e2e-passkey-browser.ts,
 * and SESSION_SECRET must be the server's: the checks age a session by
 * re-signing it.
 */
import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseSessionToken, signSessionToken } from "../lib/session";
import { BASE, check, db, device, press, runChecks, signedIn } from "./e2e-browser";

/** Moves the last sign-in 16 minutes into the past. */
async function age(page: Page) {
  const cookie = (await page.context().cookies()).find((entry) => entry.name === "spiral-session");
  const parsed = cookie && (await parseSessionToken(cookie.value));
  if (!parsed) throw new Error("no session to age");
  const value = await signSessionToken({ ...parsed.claims, createdAt: Date.now() - 16 * 60_000 });
  await page.context().addCookies([{ ...cookie, value }]);
}

const me = async (page: Page) => (await (await page.request.get(`${BASE}/api/auth/me`)).json()).data.session;

/** An injected wallet holding `key`. */
async function installWallet(page: Page, key: `0x${string}`) {
  const account = privateKeyToAccount(key);
  await page.exposeFunction("testWallet", async (method: string, params: unknown[]) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [account.address];
    if (method === "personal_sign") return account.signMessage({ message: { raw: params[0] as `0x${string}` } });
    throw new Error(`unsupported: ${method}`);
  });
  await page.addInitScript(() => {
    const call = (window as unknown as { testWallet: (m: string, p: unknown[]) => Promise<unknown> }).testWallet;
    Object.assign(window, {
      ethereum: { isMetaMask: true, request: ({ method, params }: { method: string; params?: unknown[] }) => call(method, params ?? []) },
    });
  });
  return account.address.toLowerCase();
}

const open = (page: Page, path: string) => page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
const at = (page: Page, path: string) => page.waitForURL((url) => `${url.pathname}${url.search}` === path);

await runChecks(async () => {
  const page = await device();
  await open(page, "/auth/sign-in?mode=create&return=/verify");
  const signup = await press(page, "Create a passkey", "/api/auth/passkey/signup");
  const codes: string[] = signup.body.data.recoveryCodes;
  const identityId: string = (await me(page)).identityId;
  await db.query(
    "INSERT INTO v2_linked_accounts (id, identity_id, provider, provider_subject_hash, display) VALUES ($1, $2, 'google', $1, 'test')",
    [randomUUID(), identityId],
  );

  // The account signed in on a second device, through a recovery code.
  const phone = await device();
  await open(phone, "/auth/recover");
  await phone.getByLabel("Recovery code").fill(codes[0]);
  await press(phone, "Sign in with this code", "/api/auth/recover");
  const added = await press(phone, "Register a passkey", "/api/auth/passkey/register");
  check("a fresh sign-in adds a passkey without a prompt", added.status === 200, added.status);

  await age(page);
  await open(page, "/pt-BR/auth/account");
  const google = page.getByRole("listitem").filter({ hasText: "Google" });
  await google.getByRole("button", { name: "Desvincular" }).click();
  check("the warning comes before unlinking", await google.getByText("encerra sua sessão em todos os outros").isVisible());
  await google.getByRole("button", { name: "Manter" }).click();
  check("keeping it closes the warning", (await google.getByRole("group").count()) === 0);
  await google.getByRole("button", { name: "Desvincular" }).click();
  await google.getByRole("group").getByRole("button", { name: "Desvincular" }).click();
  const prompt = page.getByRole("button", { name: "Entrar novamente" });
  await prompt.waitFor();
  const shown = await page.waitForFunction(() => {
    const button = document.querySelector(".sign-in-again button");
    if (!button) return false;
    const { top, bottom } = button.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight && document.activeElement === button;
  }, undefined, { timeout: 3000 }).catch(() => null);
  check("the prompt scrolls into view and takes focus", shown !== null);
  await prompt.click();
  await page.waitForURL("**/pt-BR/auth/confirm?*");
  check("an old sign-in asks to confirm, in Portuguese", (await page.getByRole("heading", { level: 1 }).innerText()) === "Confirme que é você.");
  check("only usable methods are offered", (await page.getByRole("button", { name: /Google/ }).count()) === 0);
  await page.getByRole("button", { name: "Continuar com passkey" }).click();
  await at(page, "/pt-BR/auth/account");
  check("confirming returns to the same page", true);

  check("the second device is still signed in", await signedIn(phone));
  await google.getByRole("button", { name: "Desvincular" }).click();
  await google.getByRole("group").getByRole("button", { name: "Desvincular" }).click();
  await page.getByText("Google desvinculado.").waitFor();
  check("unlinking signs the second device out", !(await signedIn(phone)));
  await page.reload({ waitUntil: "networkidle" });
  check("and keeps this one signed in", (await me(page))?.identityId === identityId && page.url().endsWith("/pt-BR/auth/account"));

  // Linking a wallet from an old sign-in.
  const key = generatePrivateKey();
  const wallet = await installWallet(page, key);
  await db.query("INSERT INTO v2_users (address, score, is_verified) VALUES ($1, 0.6, true)", [wallet]);
  await db.query("INSERT INTO v2_passes (id, address) VALUES ($1, $2)", [`spiral_${randomUUID()}`, wallet]);
  await age(page);
  await open(page, "/verify?mode=link-wallet");
  await page.getByRole("button", { name: /Link Wallet|Verify with/ }).first().click();
  await page.getByRole("button", { name: "Sign in again" }).click();
  await page.waitForURL("**/auth/confirm?*");
  await page.getByText("Use a recovery code instead").click();
  await page.getByLabel("Recovery code").fill(codes[1]);
  await page.getByRole("button", { name: "Confirm with this code" }).click();
  await at(page, "/verify?mode=link-wallet");
  await page.waitForLoadState("networkidle");
  const linked = page.waitForResponse(async (r) => r.url().endsWith("/api/auth/link/wallet") && Boolean((await r.json()).data?.linked));
  await page.getByRole("button", { name: /Link Wallet|Verify with/ }).first().click();
  await linked;
  check("a wallet links after confirming with a recovery code", Boolean((await me(page)).maskedWallet));

  // Confirming with the wallet, from the dashboard.
  await age(page);
  await open(page, "/dashboard#security");
  await page.getByRole("button", { name: "Register a passkey" }).click();
  await page.getByRole("button", { name: "Sign in again" }).click();
  await page.waitForURL("**/auth/confirm?*");
  await page.getByRole("button", { name: /Confirm with/ }).click();
  await page.waitForURL((url) => url.pathname + url.hash === "/dashboard#security");
  check("signing with the linked wallet confirms and returns to the dashboard", true);

  await open(page, "/auth/account");
  const walletRow = page.getByRole("listitem").filter({ hasText: "Wallet" });
  await walletRow.getByRole("button", { name: "Unlink" }).click();
  await walletRow.getByRole("group").getByRole("button", { name: "Unlink" }).click();
  await page.getByText("Wallet unlinked.").waitFor();
  const after = await me(page);
  check("unlinking the wallet takes it out of this session", after?.identityId === identityId && !after.maskedWallet, JSON.stringify(after));

  // Methods of someone else must not confirm, nor switch the account.
  const other = await device();
  await open(other, "/auth/sign-in?mode=create&return=/verify");
  await press(other, "Create a passkey", "/api/auth/passkey/signup");
  await installWallet(other, generatePrivateKey());
  await age(page);
  await other.context().addCookies(await page.context().cookies());
  await open(other, "/es/auth/confirm?return=/es/auth/account");
  await other.getByRole("button", { name: "Continuar con passkey" }).click();
  await other.getByText("Ese método no está vinculado a esta cuenta").waitFor();
  check("a passkey of another account is refused, in Spanish", (await me(other)).identityId === identityId);
  await db.query(
    "INSERT INTO v2_linked_accounts (id, identity_id, provider, provider_subject_hash, display) VALUES ($1, $2, 'wallet', $1, 'test')",
    [randomUUID(), identityId],
  );
  await open(other, "/auth/confirm");
  await other.getByRole("button", { name: /Confirm with/ }).click();
  await other.getByText("That is not linked to this account").waitFor();
  check("so is a wallet that is not linked", (await me(other)).identityId === identityId);
  await other.getByRole("button", { name: "Go back without confirming" }).click();
  await at(other, "/auth/account");
  check("going back keeps the session", await signedIn(other));

  // A session with a wallet and no identity.
  const cookie = (await other.context().cookies()).find((entry) => entry.name === "spiral-session")!;
  const claims = (await parseSessionToken(cookie.value))!.claims;
  const walletOnly = await signSessionToken({ ...claims, address: wallet, identityId: undefined });
  await other.context().addCookies([{ ...cookie, value: walletOnly }]);
  await open(other, "/auth/confirm");
  await other.getByRole("button", { name: /Confirm with/ }).click();
  await other.getByText("That is not linked to this account").waitFor();
  const kept = (await other.context().cookies()).find((entry) => entry.name === "spiral-session");
  check("a wallet-only session refuses another wallet", kept?.value === walletOnly);
  await other.context().addCookies([cookie]);

  await open(other, `/auth/confirm?return=${encodeURIComponent("/\t/other.example")}`);
  await other.getByRole("button", { name: "Go back without confirming" }).click();
  await at(other, "/auth/account");
  check("a return address on another site is ignored", true);
});
