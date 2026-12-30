import { useState } from "react";
import { isPlainAudience } from "@/lib/zk-audience";
import { ZkProveError, preloadZkArtifacts, proveHuman, randomZkSecret, scoreBandIndex } from "@/lib/zk-prove";
import { apiPost } from "./api";
import type { DashTools } from "./types";
import { Panel, SecretBox, Spinner, fill } from "./ui";

/** The proof only has to show the seal's own bar: band 1, a score of 50 or more. */
const SEAL_BAND = 1;

export default function ZkPanel({
  tools,
  score,
  verifiedHuman,
}: {
  tools: DashTools;
  score: number;
  verifiedHuman: boolean;
}) {
  const d = tools.dict.dashboard;
  const p = d.devPanel;
  const [audience, setAudience] = useState("");
  const [proof, setProof] = useState<{ audience: string; json: string } | null>(null);

  const explain = (error: unknown): string => {
    if (error instanceof ZkProveError) {
      if (error.code === "wasm-blocked") return p.zkReload;
      if (error.code === "artifact-load") return p.zkArtifactFailed;
      if (error.code === "proof-timeout") return p.zkTimeout;
      return p.zkProofFailed;
    }
    if ((error as { code?: string })?.code === "AUDIENCE_ALREADY_USED") return p.zkAlreadyUsed;
    return (error instanceof Error && error.message) || p.zkProofFailed;
  };

  const create = () => {
    if (tools.busy !== null) return;
    const target = audience.trim();
    if (!isPlainAudience(target)) {
      tools.showError(p.zkAudienceInvalid);
      return;
    }
    void tools.run(
      "zk",
      async () => {
        try {
          // A fresh secret each time: the commitment is public, so reusing
          // one would link two communities. Nobody needs the secret after
          // the proof exists, so it is not kept.
          const made = await proveHuman(randomZkSecret(), scoreBandIndex(score), SEAL_BAND, target);
          await apiPost("/api/zk/commitment", { commitment: made.publicSignals[0], audience: target });
          // Not verified here: that would use up the proof before the
          // community sees it.
          setProof({
            audience: target,
            json: JSON.stringify({ proof: made.proof, publicSignals: made.publicSignals, audience: target }),
          });
          return p.zkProofReady;
        } catch (error) {
          throw new Error(explain(error));
        }
      },
      p.zkProofFailed,
    );
  };

  return (
    <Panel title={p.zkTitle} className="dash-keys">
      <p className="dash-row-note">{p.zkText}</p>
      {!verifiedHuman ? (
        <p className="dash-row-note">{p.zkNeedsSealNote}</p>
      ) : (
        <>
          <p className="dash-row-note">{p.zkHow}</p>
          {proof ? (
            <SecretBox
              tools={tools}
              title={fill(p.zkProofTitle, { audience: proof.audience })}
              note={p.zkProofNote}
              value={proof.json}
              copyKey="zk-proof"
              copyLabel={p.zkCopyProof}
              copiedNotice={p.zkProofCopied}
              doneLabel={d.done}
              onDone={() => setProof(null)}
            />
          ) : null}
          <label htmlFor="zk-audience">{d.noPass.audienceLabel}</label>
          <div className="dash-handle-controls dash-key-create">
            <input
              id="zk-audience"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              onFocus={() => void preloadZkArtifacts()}
              placeholder={d.noPass.audiencePlaceholder}
              maxLength={64}
              onKeyDown={(e) => {
                if (e.key === "Enter") create();
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm dash-save"
              disabled={tools.busy !== null}
              onClick={create}
            >
              <Spinner on={tools.busy === "zk"} />
              {p.zkCreate}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
