/**
 * Passkeys and recovery codes in a real Chrome, with Chrome's own
 * virtual authenticator: sign up, sign out, sign in, recover, unlink.
 *
 * Needs a local server and a local database, so it is not in
 * scripts/run-ci-tests.ts. It refuses any other target.
 *
 *   DATABASE_URL=postgres://…@localhost:5432/… SESSION_SECRET=… bun run dev
 *   DATABASE_URL=<same> bun scripts/e2e-passkey-browser.ts
 *
 * BASE_URL (default http://localhost:3000) and CHROME_PATH (default:
 * the installed Chrome) are optional.
 */
import { randomUUID } from "node:crypto";
import { api, BASE, check, db, device, press, runChecks, signedIn, signIn } from "./e2e-browser";

await runChecks(async () => {
  const page = await device();
  await page.goto(`${BASE}/auth/sign-in?mode=create&return=/verify`, { waitUntil: "networkidle" });
  const signup = await press(page, "Create a passkey", "/api/auth/passkey/signup");
  const codes: string[] = signup.body?.data?.recoveryCodes ?? [];
  check("sign up with a passkey", signup.status === 200 && codes.length === 10, signup.status);
  check("the recovery codes are shown", await page.getByText(codes[0], { exact: true }).isVisible());
  check("sign out", (await api(page, "/api/auth/logout", "POST")) === 200 && !(await signedIn(page)));

  const login = await signIn(page);
  await page.waitForURL(`${BASE}/verify`);
  check("sign in with the same passkey", login.status === 200 && (await signedIn(page)), JSON.stringify(login.body));

  const lost = await device();
  await lost.goto(`${BASE}/auth/sign-in`, { waitUntil: "networkidle" });
  await lost.getByRole("link", { name: "Use a recovery code" }).click();
  await lost.waitForURL(`${BASE}/auth/recover`);
  const field = lost.getByLabel("Recovery code");
  await field.fill("not a code");
  await lost.getByRole("button", { name: "Sign in with this code" }).click();
  check("a malformed code is explained", await lost.getByText("That does not look like a recovery code").isVisible());
  await field.fill("0000-0000-0000-0000-0000-0000-0000-0000");
  const wrong = await press(lost, "Sign in with this code", "/api/auth/recover");
  check("a wrong code is refused", wrong.status === 401 && !(await signedIn(lost)), wrong.status);
  await field.fill(codes[0].toUpperCase());
  const recovered = await press(lost, "Sign in with this code", "/api/auth/recover");
  check("a recovery code signs in on another device", recovered.status === 200 && (await signedIn(lost)), recovered.status);
  const added = await press(lost, "Register a passkey", "/api/auth/passkey/register");
  check("a new passkey can be added right there", added.status === 200, JSON.stringify(added.body));
  await api(lost, "/api/auth/logout", "POST");
  check("the new passkey signs in", (await signIn(lost)).status === 200);
  await api(lost, "/api/auth/logout", "POST");
  await lost.goto(`${BASE}/auth/recover`, { waitUntil: "networkidle" });
  await lost.getByLabel("Recovery code").fill(codes[0]);
  check("a used code is refused", (await press(lost, "Sign in with this code", "/api/auth/recover")).status === 401);

  for (const [path, title] of [["/pt-BR/auth/recover", "Recupere seu acesso."], ["/es/auth/recover", "Recupera tu acceso."]]) {
    await lost.goto(`${BASE}${path}`);
    check(`${path} is translated`, (await lost.getByRole("heading", { level: 1 }).innerText()) === title);
  }

  // A second method, so the passkeys may be unlinked.
  const identityId = recovered.body.data.identityId as string;
  await db.query(
    "INSERT INTO v2_linked_accounts (id, identity_id, provider, provider_subject_hash, display) VALUES ($1, $2, 'google', $1, 'test')",
    [randomUUID(), identityId],
  );
  const { rows: before } = await db.query("SELECT * FROM v2_passkeys WHERE identity_id = $1", [identityId]);
  await page.goto(`${BASE}/auth/account`, { waitUntil: "networkidle" });
  const row = page.getByRole("listitem").filter({ hasText: "Passkey" });
  check("several passkeys show as one row", (await row.count()) === 1, await row.count());
  await row.getByRole("button", { name: "Unlink" }).click();
  await row.getByRole("group").getByRole("button", { name: "Unlink" }).click();
  await page.getByText("Passkey unlinked.").waitFor();
  const { rows: after } = await db.query("SELECT 1 FROM v2_passkeys WHERE identity_id = $1", [identityId]);
  check("unlinking removes the stored passkeys", before.length === 2 && after.length === 0, `${before.length} -> ${after.length}`);
  await api(page, "/api/auth/logout", "POST");
  check("an unlinked passkey no longer signs in", (await signIn(page)).status === 401);

  // The state left by unlinks made before credentials were removed too.
  for (const old of before) {
    await db.query(
      "INSERT INTO v2_passkeys (credential_id, identity_id, public_key_jwk, sign_count) VALUES ($1, $2, $3, $4)",
      [old.credential_id, old.identity_id, old.public_key_jwk, old.sign_count],
    );
  }
  const stale = await signIn(page);
  check("nor does one whose record was left behind", stale.status === 401 && !(await signedIn(page)), stale.status);
});
