"use client";

import { useState } from "react";
import { b64urlToBytes, bytesToB64url } from "@/lib/b64url";
import { APP_URL } from "@/lib/subdomains";
import SignInAgain from "@/components/SignInAgain";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

/**
 * Passkey sign-in / registration buttons (WebAuthn JSON API).
 *
 * Honest scope, shown under the buttons: a passkey proves possession
 * of a device credential. It does NOT prove humanity — it never
 * raises the score or grants the Verified Human seal.
 */

class ApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new ApiError(
      json?.error?.message || `Request failed (${response.status}). Please try again.`,
      json?.error?.code,
    );
  }
  return json.data as T;
}

function webauthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

function friendlyError(err: unknown, d: Dictionary = en): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError") {
      return d.passkey.cancelled;
    }
    if (err.name === "NotSupportedError" || err.name === "SecurityError") {
      return d.passkey.unsupported;
    }
    if (err.name === "InvalidStateError") {
      return d.passkey.alreadyRegistered;
    }
    if (err.name === "AbortError") return d.passkey.interrupted;
  }
  if (err instanceof ApiError && err.code === "OTHER_ACCOUNT") return d.auth.confirm.otherAccount;
  if (err instanceof Error && err.message) return err.message;
  return d.passkey.generic;
}

interface RegistrationOptionsResponse {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: "public-key"; alg: number }[];
  timeout?: number;
  attestation: "none";
  authenticatorSelection: { residentKey: string; userVerification: string; requireResidentKey: boolean };
  excludeCredentials?: { type: "public-key"; id: string; transports?: string[] }[];
}

interface AuthenticationOptionsResponse {
  challenge: string;
  rpId: string;
  allowCredentials?: { type: "public-key"; id: string; transports?: string[] }[];
  timeout?: number;
  userVerification: "preferred";
}

/**
 * Sign in with an existing passkey. No wallet needed at this step.
 * `onConfirmed` turns it into a confirmation of the account already
 * signed in: a passkey of another account is refused.
 */
export function PasskeyLoginButton({
  returnTo,
  dict = en,
  onConfirmed,
}: { returnTo?: string; dict?: Dictionary; onConfirmed?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function login() {
    setBusy(true);
    setError("");
    try {
      if (!webauthnSupported()) {
        throw new Error(
          dict.passkey.unavailableLogin,
        );
      }
      const options = await apiPost<AuthenticationOptionsResponse>("/api/auth/passkey/login-options", {});
      const credential = (await navigator.credentials.get({
        publicKey: {
          challenge: b64urlToBytes(options.challenge),
          rpId: options.rpId,
          allowCredentials: (options.allowCredentials ?? []).map((cred) => ({
            type: "public-key" as const,
            id: b64urlToBytes(cred.id),
            transports: cred.transports as AuthenticatorTransport[] | undefined,
          })),
          timeout: options.timeout,
          userVerification: "preferred",
        },
      })) as PublicKeyCredential | null;
      if (!credential) throw new Error(dict.passkey.noPasskeySelected);
      const response = credential.response as AuthenticatorAssertionResponse;
      await apiPost("/api/auth/passkey/login", {
        ...(onConfirmed ? { confirm: true } : {}),
        challenge: options.challenge,
        response: {
          id: bytesToB64url(credential.rawId),
          rawId: bytesToB64url(credential.rawId),
          type: credential.type,
          response: {
            clientDataJSON: bytesToB64url(response.clientDataJSON),
            authenticatorData: bytesToB64url(response.authenticatorData),
            signature: bytesToB64url(response.signature),
            userHandle: response.userHandle ? bytesToB64url(response.userHandle) : null,
          },
        },
      });
      if (onConfirmed) onConfirmed();
      else window.location.assign(returnTo ?? APP_URL);
    } catch (err) {
      setError(friendlyError(err, dict));
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void login()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {busy ? dict.passkey.waiting : dict.passkey.continue}
      </button>
      {error ? (
        <p className="status status-error" role="alert" style={{ marginTop: "0.6rem" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Create a brand-new Spiral identity with a passkey — no wallet, no
 * session, no email. This is the "Create Account" path.
 *
 * Before this existed, passkey registration required a session
 * (register-options returned 401 without one), so a wallet-less new
 * user literally could not create an account: the only ways in were
 * a wallet signature or Google, which was unconfigured. Signup mints a fresh identity server-side, binds
 * the challenge to it, and on success creates the session and shows
 * one-time recovery codes. A passkey never proves humanity.
 */
export function PasskeySignupButton({ returnTo, dict = en }: { returnTo?: string; dict?: Dictionary }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  async function signup() {
    setBusy(true);
    setError("");
    try {
      if (!webauthnSupported()) {
        throw new Error(
          dict.passkey.unavailableCreate,
        );
      }
      const options = await apiPost<RegistrationOptionsResponse & { identityId: string }>(
        "/api/auth/passkey/signup-options",
        {},
      );
      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge: b64urlToBytes(options.challenge),
          rp: options.rp,
          user: {
            id: b64urlToBytes(options.user.id),
            name: options.user.name,
            displayName: options.user.displayName,
          },
          pubKeyCredParams: options.pubKeyCredParams,
          timeout: options.timeout,
          attestation: options.attestation,
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: "preferred",
            requireResidentKey: false,
          },
          excludeCredentials: (options.excludeCredentials ?? []).map((cred) => ({
            type: "public-key" as const,
            id: b64urlToBytes(cred.id),
            transports: cred.transports as AuthenticatorTransport[] | undefined,
          })),
        },
      })) as PublicKeyCredential | null;
      if (!credential) throw new Error(dict.passkey.noPasskeyCreated);
      const response = credential.response as AuthenticatorAttestationResponse;
      const transports =
        typeof response.getTransports === "function" ? response.getTransports() : undefined;
      const result = await apiPost<{ recoveryCodes: string[] }>("/api/auth/passkey/signup", {
        identityId: options.identityId,
        challenge: options.challenge,
        response: {
          id: bytesToB64url(credential.rawId),
          rawId: bytesToB64url(credential.rawId),
          type: credential.type,
          response: {
            clientDataJSON: bytesToB64url(response.clientDataJSON),
            attestationObject: bytesToB64url(response.attestationObject),
            ...(transports ? { transports } : {}),
          },
        },
      });
      setRecoveryCodes(result.recoveryCodes);
    } catch (err) {
      setError(friendlyError(err, dict));
      setBusy(false);
    }
  }

  if (recoveryCodes) {
    return (
      <div>
        <p className="status" role="status">
          {dict.passkey.signupSaveCodes}
        </p>
        <ul className="recovery-codes">
          {recoveryCodes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => window.location.assign(returnTo ?? APP_URL)}
        >
          {returnTo === "/verify" ? dict.passkey.continueToVerify : dict.passkey.continueToDashboard}
        </button>
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void signup()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {busy ? dict.passkey.waiting : dict.passkey.create}
      </button>
      {error ? (
        <p className="status status-error" role="alert" style={{ marginTop: "0.6rem" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Register a passkey for the signed-in identity. Requires a session. */
export function PasskeyRegisterButton({
  dict = en,
  className = "btn btn-outline",
  onRegistered,
}: { dict?: Dictionary; className?: string; onRegistered?: () => void } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [signInAgain, setSignInAgain] = useState(false);

  async function register() {
    setBusy(true);
    setError("");
    setDone(false);
    setSignInAgain(false);
    try {
      if (!webauthnSupported()) {
        throw new Error(
          dict.passkey.unavailableSignIn,
        );
      }
      const options = await apiPost<RegistrationOptionsResponse>("/api/auth/passkey/register-options", {});
      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge: b64urlToBytes(options.challenge),
          rp: options.rp,
          user: {
            id: b64urlToBytes(options.user.id),
            name: options.user.name,
            displayName: options.user.displayName,
          },
          pubKeyCredParams: options.pubKeyCredParams,
          timeout: options.timeout,
          attestation: options.attestation,
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: "preferred",
            requireResidentKey: false,
          },
          excludeCredentials: (options.excludeCredentials ?? []).map((cred) => ({
            type: "public-key" as const,
            id: b64urlToBytes(cred.id),
            transports: cred.transports as AuthenticatorTransport[] | undefined,
          })),
        },
      })) as PublicKeyCredential | null;
      if (!credential) throw new Error(dict.passkey.noPasskeyCreated);
      const response = credential.response as AuthenticatorAttestationResponse;
      const transports =
        typeof response.getTransports === "function" ? response.getTransports() : undefined;
      await apiPost("/api/auth/passkey/register", {
        challenge: options.challenge,
        response: {
          id: bytesToB64url(credential.rawId),
          rawId: bytesToB64url(credential.rawId),
          type: credential.type,
          response: {
            clientDataJSON: bytesToB64url(response.clientDataJSON),
            attestationObject: bytesToB64url(response.attestationObject),
            ...(transports ? { transports } : {}),
          },
        },
      });
      setDone(true);
      onRegistered?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === "RECENT_AUTH_REQUIRED") setSignInAgain(true);
      else setError(friendlyError(err, dict));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className={className} disabled={busy} onClick={() => void register()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {busy ? dict.passkey.waiting : dict.passkey.register}
      </button>
      {done ? (
        <p className="status" role="status" style={{ marginTop: "0.6rem" }}>
          {dict.passkey.registered}
        </p>
      ) : null}
      {signInAgain ? <SignInAgain dict={dict} /> : null}
      {error ? (
        <p className="status status-error" role="alert" style={{ marginTop: "0.6rem" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Both buttons together, with the honest-scope note. */
export default function PasskeyButtons({ dict = en }: { dict?: Dictionary } = {}) {
  return (
    <div>
      <div className="btn-row" style={{ justifyContent: "center" }}>
        <PasskeyLoginButton dict={dict} />
        <PasskeyRegisterButton dict={dict} />
      </div>
      <p className="small" style={{ marginTop: "0.8rem", textAlign: "center" }}>
        {dict.passkey.note}
      </p>
    </div>
  );
}
