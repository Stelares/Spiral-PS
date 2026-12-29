import { useState } from "react";
import { composeScopedAudience, isPlainAudience } from "@/lib/zk-audience";
import {
  ZK_SECRET_STORAGE_KEY,
  ZkProveError,
  computeCommitment,
  preloadZkArtifacts,
  proveHuman,
  randomZkSecret,
  scoreBandIndex,
} from "@/lib/zk-prove";
import { apiPost } from "./api";
import type { DashTools } from "./types";
import { Panel, SecretBox, Spinner, fill } from "./ui";
import type { AccountData } from "./useAccountData";

export default function ZkPanel({
  tools,
  score,
  verifiedHuman,
  account,
}: {
  tools: DashTools;
  score: number;
  verifiedHuman: boolean;
  account: AccountData;
}) {
  const d = tools.dict.dashboard;
  const p = d.devPanel;
  const { busy } = tools;
  const [audience, setAudience] = useState("");
  // Per-app / per-action scoping (Area 2): when both are filled
  // the proof is scoped to `<appId>.<actionId>` instead of the
  // plain audience above — same secret, separate nullifier per
  // app+action, so the proof can't be replayed elsewhere.
  const [appId, setAppId] = useState("");
  const [actionId, setActionId] = useState("");
  const [secret, setSecret] = useState<string | null>(() => {
    // Lazy initializer (not an effect): the secret lives in this
    // browser's localStorage so the same device can prove again.
    try {
      return typeof window === "undefined" ? null : window.localStorage.getItem(ZK_SECRET_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [commitment, setCommitment] = useState<string | null>(null);
  const [proofJson, setProofJson] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  // Live preview of the scoped audience (null when app/action are
  // empty or invalid — the plain audience is used instead).
  const scopedPreview: string | null = (() => {
    if (appId.trim() === "" || actionId.trim() === "") return null;
    try {
      return composeScopedAudience(appId.trim(), actionId.trim());
    } catch {
      return null;
    }
  })();
  const activeUntil =
    account.account.status === "ready"
      ? tools.formatDate(account.account.data.zkCommitment?.expiresAt)
      : null;

  /** Step 1 — create a ZK commitment. The secret is generated here, in
   *  the browser, and never sent anywhere: only the commitment goes to
   *  the server for registration. */
  const createCommitment = () => {
    if (!verifiedHuman) {
      tools.showError(d.zkNeedsSeal);
      return;
    }
    void tools.run(
      "zk",
      async () => {
        const band = scoreBandIndex(Number(score));
        const fresh = randomZkSecret();
        // Only the server's own messages are fit to show; a failure in
        // the browser's hashing would surface raw engine text.
        const computed = await computeCommitment(fresh, band).catch(() => {
          throw new Error(d.zkCommitmentFailed);
        });
        const registered = await apiPost<{ commitment: string; expiresAt: string }>(
          "/api/zk/commitment",
          { commitment: computed, band },
        );
        try {
          window.localStorage.setItem(ZK_SECRET_STORAGE_KEY, fresh);
        } catch {
          // Private mode: keep it in memory for this session only.
        }
        setSecret(fresh);
        setCommitment(registered.commitment);
        setProofJson(null);
        setVerified(false);
        account.reload("account");
        // The user proves next: warm the 2.2 MB artifacts + snarkjs in
        // the background now, so the prove click is a cache hit.
        void preloadZkArtifacts();
        return d.zkCommitmentRegistered;
      },
      d.zkCommitmentFailed,
    );
  };

  /** Step 2 — prove in the browser for one audience, then verify via
   *  the API. Verifying consumes the proof for that audience (the
   *  nullifier is recorded), so only verify a proof you mean to use.
   *  When app + action are both filled, the audience is the scoped
   *  `<appId>.<actionId>` form; otherwise the plain audience above.
   *  Either way the secret never leaves the browser — the proof is
   *  computed here and only the proof + public signals are sent. */
  const prove = () => {
    if (!secret || !commitment || busy !== null) return;
    let target: string;
    if (appId.trim() !== "" || actionId.trim() !== "") {
      try {
        target = composeScopedAudience(appId.trim(), actionId.trim());
      } catch {
        tools.showError(d.zkScopedInvalid);
        return;
      }
    } else {
      target = audience.trim();
      if (!isPlainAudience(target)) {
        tools.showError(d.zkAudienceInvalid);
        return;
      }
    }
    void tools.run(
      "zk",
      async () => {
        try {
          const { proof, publicSignals } = await proveHuman(secret, scoreBandIndex(Number(score)), 1, target);
          setProofJson(JSON.stringify({ proof, publicSignals }, null, 2));
          const result = await apiPost<{ verifiedHuman: boolean }>("/api/zk/verify", {
            proof,
            publicSignals,
            audience: target,
          });
          setVerified(result.verifiedHuman);
          return d.zkProofVerified;
        } catch (err) {
          // proveHuman throws a coded ZkProveError: show the localized
          // message for the failure mode the user can act on (missing
          // files, timeout) instead of the prover's raw error. Anything
          // else — including a proof the circuit rejected — falls back
          // to the generic message.
          const code = err instanceof ZkProveError ? err.code : null;
          throw new Error(
            code === "artifact-load"
              ? d.zkProofArtifactFailed
              : code === "proof-timeout"
                ? d.zkProofTimeout
                : d.zkProofFailed,
          );
        }
      },
      d.zkProofFailed,
    );
  };

  const proveOnEnter = (e: { key: string }) => {
    if (e.key === "Enter") prove();
  };

  return (
    <Panel title={p.zkTitle} className="dash-keys">
      <p className="dash-row-note">{p.zkText}</p>
      {activeUntil && !commitment ? (
        <p className="dash-row-note dash-strong-note">{fill(p.zkActive, { date: activeUntil })}</p>
      ) : null}
      {!verifiedHuman ? (
        <p className="dash-row-note">{p.zkNeedsSealNote}</p>
      ) : (
        <>
          {secret ? (
            <SecretBox
              tools={tools}
              title={p.zkSecretTitle}
              note={p.zkSecretNote}
              value={secret}
              copyKey="zk-secret"
              copyLabel={p.copySecret}
              copiedNotice={p.zkSecretCopied}
            >
              {commitment ? (
                <p>
                  <strong>{p.commitmentLabel}</strong>{" "}
                  <code className="dash-new-key-value">{commitment.slice(0, 24)}…</code>
                </p>
              ) : null}
            </SecretBox>
          ) : null}
          <div className="dash-row-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy !== null}
              onClick={createCommitment}
            >
              <Spinner on={busy === "zk"} />
              {commitment || activeUntil ? p.rotateCommitment : p.createCommitment}
            </button>
          </div>
          {commitment ? (
            <>
              <label htmlFor="zk-audience">{d.noPass.audienceLabel}</label>
              <div className="dash-handle-controls dash-key-create">
                <input
                  id="zk-audience"
                  value={audience}
                  onChange={(e) => setAudience(e.target.value)}
                  placeholder={d.noPass.audiencePlaceholder}
                  maxLength={64}
                  onKeyDown={proveOnEnter}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm dash-save"
                  disabled={busy !== null}
                  onClick={prove}
                >
                  <Spinner on={busy === "zk"} />
                  {p.proveVerify}
                </button>
              </div>
              <p className="dash-row-note">{d.zkScopedNote}</p>
              <div className="dash-handle-controls dash-key-create">
                <label htmlFor="zk-app-id" className="sr-only">{d.zkAppLabel}</label>
                <input
                  id="zk-app-id"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder={d.zkAppPlaceholder}
                  maxLength={32}
                  autoComplete="off"
                />
                <label htmlFor="zk-action-id" className="sr-only">{d.zkActionLabel}</label>
                <input
                  id="zk-action-id"
                  value={actionId}
                  onChange={(e) => setActionId(e.target.value)}
                  placeholder={d.zkActionPlaceholder}
                  maxLength={32}
                  autoComplete="off"
                  onKeyDown={proveOnEnter}
                />
              </div>
              {scopedPreview ? (
                <p className="dash-row-note">
                  {d.zkScopedAudienceLabel}: <code>{scopedPreview}</code>
                </p>
              ) : null}
              {verified ? <p className="dash-row-note">{p.zkVerifiedNote}</p> : null}
              {proofJson ? (
                <div className="dash-new-key">
                  <code className="dash-new-key-value">{proofJson.slice(0, 600)}…</code>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </Panel>
  );
}
