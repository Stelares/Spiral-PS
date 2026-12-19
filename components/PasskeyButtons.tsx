"use client";

import { useState } from "react";
import { APP_URL } from "@/lib/subdomains";

/**
 * Passkey sign-in / registration buttons (WebAuthn JSON API).
 *
 * Honest scope, shown under the buttons: a passkey proves possession
 * of a device credential. It does NOT prove humanity — it never
 * raises the score or grants the Verified Human seal.
 */

function b64urlToBytes(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return bytes.buffer as ArrayBuffer;
}

function bytesToB64url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new Error(json?.error?.message || `Request failed (${response.status}). Please try again.`);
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

function friendlyError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError") {
      return "The passkey prompt was cancelled or timed out. Tap again and approve it on your device.";
    }
    if (err.name === "NotSupportedError" || err.name === "SecurityError") {
      return "This browser or device does not support passkeys here. Try a modern browser on this device, or sign in with your wallet instead.";
    }
    if (err.name === "InvalidStateError") {
      return "This passkey is already registered on this device. Use “Continue with Passkey” to sign in instead.";
    }
    if (err.name === "AbortError") return "The passkey request was interrupted. Please try again.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "Something went wrong with the passkey. Please try again or sign in with your wallet.";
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

/** Sign in with an existing passkey. No wallet needed at this step. */
export function PasskeyLoginButton({ returnTo }: { returnTo?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function login() {
    setBusy(true);
    setError("");
    try {
      if (!webauthnSupported()) {
        throw new Error(
          "Passkeys are not available in this browser. Try a modern browser (Chrome, Safari, Edge or Firefox on a current device), or sign in with your wallet instead.",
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
      if (!credential) throw new Error("No passkey was selected. Please try again.");
      const response = credential.response as AuthenticatorAssertionResponse;
      await apiPost("/api/auth/passkey/login", {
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
      window.location.assign(returnTo ?? APP_URL);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void login()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {busy ? "Waiting for your device…" : "Continue with Passkey"}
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
export function PasskeySignupButton({ returnTo }: { returnTo?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  async function signup() {
    setBusy(true);
    setError("");
    try {
      if (!webauthnSupported()) {
        throw new Error(
          "Passkeys are not available in this browser. Try a modern browser (Chrome, Safari, Edge or Firefox on a current device), or create your account with your wallet instead.",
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
      if (!credential) throw new Error("No passkey was created. Please try again.");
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
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  if (recoveryCodes) {
    return (
      <div>
        <p className="status" role="status">
          Your account is created. Save these recovery codes somewhere safe — they are the only
          way back in if you lose this device.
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
          {returnTo === "/verify" ? "Continue to Verify" : "Continue to Dashboard"}
        </button>
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void signup()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {busy ? "Waiting for your device…" : "Create a passkey"}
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
export function PasskeyRegisterButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function register() {
    setBusy(true);
    setError("");
    setDone(false);
    try {
      if (!webauthnSupported()) {
        throw new Error(
          "Passkeys are not available in this browser. Try a modern browser (Chrome, Safari, Edge or Firefox on a current device), or keep signing in with your wallet.",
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
      if (!credential) throw new Error("No passkey was created. Please try again.");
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
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void register()}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        {busy ? "Waiting for your device…" : "Register a passkey"}
      </button>
      {done ? (
        <p className="status" role="status" style={{ marginTop: "0.6rem" }}>
          Passkey registered. Next time, sign in with your device instead of your wallet.
        </p>
      ) : null}
      {error ? (
        <p className="status status-error" role="alert" style={{ marginTop: "0.6rem" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Both buttons together, with the honest-scope note. */
export default function PasskeyButtons() {
  return (
    <div>
      <div className="btn-row" style={{ justifyContent: "center" }}>
        <PasskeyLoginButton />
        <PasskeyRegisterButton />
      </div>
      <p className="small" style={{ marginTop: "0.8rem", textAlign: "center" }}>
        A passkey proves you control this device. It does not prove you are
        human — it never changes your score or your Verified Human seal.
      </p>
    </div>
  );
}
