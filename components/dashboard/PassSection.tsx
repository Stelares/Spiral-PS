import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { apiPost } from "./api";
import type { DashTools, PassInfo } from "./types";
import { Panel, Pill, Spinner, fill } from "./ui";

const HANDLE_RE = /^[a-z0-9_]{3,24}$/;

interface PassUpdate {
  id: string;
  handle: string | null;
  shortCode: string | null;
  isPublic: boolean;
  path: string;
}

export default function PassSection({
  tools,
  pass,
  onPassChange,
  verifiedHuman,
  scorePct,
  wallet,
  shareUrl,
  passHref,
  qr,
  badgeSnippet,
}: {
  tools: DashTools;
  pass: PassInfo;
  onPassChange: (change: Partial<PassInfo>) => void;
  verifiedHuman: boolean;
  scorePct: number;
  wallet: string | null;
  shareUrl: string;
  passHref: string;
  qr: string | null;
  badgeSnippet: string;
}) {
  const d = tools.dict.dashboard;
  const p = d.passPanel;
  const { busy, copied } = tools;
  const [handle, setHandle] = useState(pass.handle ?? "");
  const handleChanged = handle !== (pass.handle ?? "");
  const handleValid = HANDLE_RE.test(handle);
  const shownUrl = shareUrl.replace("https://www.", "");

  const update = (
    action: "public" | "handle" | "remove",
    body: { public?: boolean; handle?: string | null },
    done: string,
  ) =>
    tools.run(
      action,
      async () => {
        const updated = await apiPost<PassUpdate>("/api/pass", body);
        onPassChange({
          handle: updated.handle,
          shortCode: updated.shortCode,
          path: updated.path,
          isPublic: updated.isPublic,
        });
        // Toggling visibility must not throw away a handle being typed.
        if (action !== "public") setHandle(updated.handle ?? "");
        return done;
      },
      d.actionFailed,
    );

  const steps = p.steps.map((label, i) => ({
    label,
    done: i === 0 ? Boolean(pass.handle) : i === 1 ? pass.isPublic : false,
  }));
  const activeStep = steps.findIndex((step) => !step.done);

  return (
    <>
      <Panel
        title={p.previewTitle}
        aside={
          <Pill tone={pass.isPublic ? "ok" : "muted"}>
            {pass.isPublic ? p.publicBadge : p.privateBadge}
          </Pill>
        }
      >
        <div className={`dash-preview${pass.isPublic ? "" : " is-private"}`}>
          <Image
            className={`dash-preview-seal${verifiedHuman ? "" : " seal-dim"}`}
            src="/logo.png"
            alt=""
            width={44}
            height={65}
          />
          <div className="dash-preview-main">
            <p className="dash-preview-state">
              {verifiedHuman ? `✓ ${d.sealStates.verifiedHuman}` : d.sealStates.notVerified}
            </p>
            <p className="mono dash-preview-link">{shownUrl}</p>
            <p className="dash-row-note">
              {p.previewScoreA}{scorePct}{p.previewScoreB}<code>{wallet}</code>
              {pass.isPublic ? "" : p.previewPrivateSuffix}
            </p>
          </div>
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="dash-qr"
              src={qr}
              alt={fill(p.qrAlt, { url: shareUrl })}
              width={88}
              height={88}
            />
          ) : null}
        </div>
        <div className="dash-row-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!pass.isPublic}
            aria-describedby={pass.isPublic ? undefined : "share-note"}
            onClick={() => tools.copyText(shareUrl, "link", p.passLinkCopied)}
          >
            {copied === "link" ? d.copied : p.copyPassLink}
          </button>
          <Link className="btn btn-outline btn-sm" href={passHref}>
            {pass.isPublic ? p.viewPass : p.previewPrivateLink}
          </Link>
        </div>
        {!pass.isPublic ? (
          <p className="dash-row-note" id="share-note">{p.makePublicFirstNote}</p>
        ) : null}
      </Panel>

      <Panel title={p.settingsTitle}>
        <ol className="dash-steps" aria-label={p.sharingSetupAria}>
          {steps.map((step, index) => (
            <li
              key={step.label}
              className={step.done ? "done" : index === activeStep ? "active" : ""}
              aria-current={index === activeStep ? "step" : undefined}
            >
              <span className="dash-step-dot" aria-hidden="true">
                {step.done ? "✓" : index + 1}
              </span>
              {step.label}
            </li>
          ))}
        </ol>
        <div className="dash-row dash-handle-row">
          <label htmlFor="handle">{p.handleLabel}</label>
          <div className="dash-handle-controls">
            <div className="input-prefix dash-input-prefix">
              <span aria-hidden="true">spiralid.com/@</span>
              <input
                id="handle"
                value={handle}
                onChange={(e) =>
                  setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))
                }
                placeholder={p.handlePlaceholder}
                maxLength={24}
                autoComplete="off"
                aria-describedby="handle-hint"
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm dash-save"
              disabled={busy !== null || !handleValid || !handleChanged}
              onClick={() => update("handle", { handle }, fill(p.handleSaved, { handle }))}
            >
              <Spinner on={busy === "handle"} />
              {p.save}
            </button>
          </div>
          <div className="dash-handle-foot">
            <p className="dash-row-note" id="handle-hint">{p.handleHint}</p>
            {pass.handle ? (
              <button
                type="button"
                className="dash-remove"
                disabled={busy !== null}
                onClick={() => update("remove", { handle: null }, p.handleRemoved)}
              >
                {busy === "remove" ? p.removing : p.removeHandle}
              </button>
            ) : null}
          </div>
        </div>
        <div className="dash-row switch-row dash-switch-row">
          <div>
            <strong>{p.publicLabel}</strong>
            <p>{pass.isPublic ? p.publicText : p.privateText}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pass.isPublic}
            aria-label={p.makePublicAria}
            className="switch"
            disabled={busy !== null}
            onClick={() =>
              update("public", { public: !pass.isPublic }, pass.isPublic ? p.nowPrivate : p.nowPublic)
            }
          />
        </div>
      </Panel>

      <Panel title={p.embedBadge}>
        <p className="dash-row-note">{pass.isPublic ? p.embedPublicText : p.embedPrivateText}</p>
        <pre className="dash-code" tabIndex={0}>{badgeSnippet}</pre>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={!pass.isPublic}
          onClick={() => tools.copyText(badgeSnippet, "badge", p.badgeCopied)}
        >
          {copied === "badge" ? d.copied : p.copyBadgeCode}
        </button>
      </Panel>
    </>
  );
}
