"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { PasskeyRegisterButton } from "@/components/PasskeyButtons";
import type { Dictionary } from "@/lib/i18n";

/**
 * Sign in with a single-use recovery code. On success the session
 * cookie is already set, so the same page offers to add a passkey
 * before the user leaves and needs another code.
 *
 * With `confirm`, it confirms the account already signed in instead:
 * only that identity's codes count, and `onConfirmed` takes over.
 */
export default function RecoverClient({
  dict,
  accountHref,
  signInHref,
  confirm,
}: {
  dict: Dictionary;
  accountHref: string;
  signInHref: string;
  confirm?: { identityId: string; onConfirmed: () => void };
}) {
  const d = dict.auth.recover;
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const normalized = code.replace(/[\s-]/g, "");
    if (!normalized) {
      setError(d.errors.required);
      return;
    }
    // 8 groups of 4, or 4 groups for codes issued before 2026-12-28.
    if (!/^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i.test(normalized)) {
      setError(d.errors.format);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: normalized, identityId: confirm?.identityId }),
      });
      if (response.ok && confirm) {
        confirm.onConfirmed();
      } else if (response.ok) {
        setCode("");
        setDone(true);
      } else if (response.status === 401) {
        setError(d.errors.invalid);
      } else if (response.status === 429) {
        setError(d.errors.rateLimited);
      } else {
        setError(d.errors.default);
      }
    } catch {
      setError(d.errors.default);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card auth-card rise rise-1">
        <div role="status">
          <h2>{d.doneTitle}</h2>
          <p>{d.doneText}</p>
        </div>
        <div className="auth-methods">
          <PasskeyRegisterButton dict={dict} className="btn btn-primary" />
          <Link className="btn btn-outline" href={accountHref}>{d.account}</Link>
        </div>
      </div>
    );
  }

  const form = (
      <form className="auth-recover-form" onSubmit={(event) => void submit(event)} noValidate>
        <label htmlFor="recovery-code">{d.label}</label>
        <input
          id="recovery-code"
          name="recovery-code"
          type="text"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={80}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "recovery-code-error recovery-code-help" : "recovery-code-help"}
        />
        {error ? (
          <p id="recovery-code-error" className="auth-error" role="alert">{error}</p>
        ) : null}
        <p id="recovery-code-help" className="auth-method-note">{d.help}</p>
        <button type="submit" className="btn btn-primary auth-btn" disabled={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          {busy ? d.submitting : confirm ? d.confirm : d.submit}
        </button>
      </form>
  );
  if (confirm) return form;

  return (
    <div className="card auth-card rise rise-1">
      {form}
      <p className="auth-alt"><Link href={signInHref}>{d.back}</Link></p>
    </div>
  );
}
