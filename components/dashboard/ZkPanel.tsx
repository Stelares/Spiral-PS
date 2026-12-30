import type { DashTools } from "./types";
import { Panel, Pill } from "./ui";

export default function ZkPanel({ tools }: { tools: DashTools }) {
  const p = tools.dict.dashboard.devPanel;
  return (
    <Panel title={p.zkTitle} aside={<Pill tone="muted">{p.zkUnavailable}</Pill>} className="dash-keys">
      <p className="dash-row-note">{p.zkText}</p>
      <p className="dash-row-note">{p.zkUnavailableNote}</p>
    </Panel>
  );
}
