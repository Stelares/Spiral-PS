import { useState } from "react";
import { apiPost } from "./api";
import type { DashTools } from "./types";
import { Panel, SecretBox, Spinner } from "./ui";

/** Issues a signed credential for one audience: the seal credential
 *  of a pass, or the Basic Verified one of a wallet-free account. */
export default function CredentialForm({
  tools,
  kind,
}: {
  tools: DashTools;
  kind: "credential" | "basic-credential";
}) {
  const d = tools.dict.dashboard;
  const [audience, setAudience] = useState("");
  const [credential, setCredential] = useState<string | null>(null);
  const copy =
    kind === "credential"
      ? {
          title: d.devPanel.credentialTitle,
          text: d.devPanel.credentialText,
          issuedTitle: d.devPanel.credentialIssuedTitle,
          issuedNote: d.devPanel.credentialIssuedNote,
          issued: d.credentialIssued,
          copied: d.devPanel.credentialCopied,
          failed: d.credentialFailed,
        }
      : {
          title: d.noPass.basicCredTitle,
          text: d.noPass.basicCredText,
          issuedTitle: d.noPass.basicCredIssuedTitle,
          issuedNote: d.noPass.basicCredIssuedNote,
          issued: d.basicCredentialIssued,
          copied: d.basicCredentialCopied,
          failed: d.basicCredentialFailed,
        };
  const inputId = `${kind}-audience`;

  const issue = () => {
    if (tools.busy !== null) return;
    void tools.run(
      kind,
      async () => {
        const trimmed = audience.trim();
        const issued = await apiPost<{ credential: string; expiresAt: string }>(
          `/api/pass/${kind}`,
          trimmed ? { audience: trimmed } : {},
        );
        setCredential(issued.credential);
        return copy.issued;
      },
      copy.failed,
    );
  };

  return (
    <Panel title={copy.title} className="dash-keys">
      <p className="dash-row-note">{copy.text}</p>
      {credential ? (
        <SecretBox
          tools={tools}
          title={copy.issuedTitle}
          note={copy.issuedNote}
          value={credential}
          copyKey={kind}
          copyLabel={d.copyCredential}
          copiedNotice={copy.copied}
          doneLabel={d.done}
          onDone={() => setCredential(null)}
        />
      ) : null}
      <label htmlFor={inputId}>{d.noPass.audienceLabel}</label>
      <div className="dash-handle-controls dash-key-create">
        <input
          id={inputId}
          value={audience}
          onChange={(e) => setAudience(e.target.value)}
          placeholder={d.noPass.audiencePlaceholder}
          maxLength={64}
          onKeyDown={(e) => {
            if (e.key === "Enter") issue();
          }}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm dash-save"
          disabled={tools.busy !== null}
          onClick={issue}
        >
          <Spinner on={tools.busy === kind} />
          {d.issueCredential}
        </button>
      </div>
    </Panel>
  );
}
