import type { ReactNode } from "react";
import type { DashTools, SectionId } from "./types";

// Fill "{name}" placeholders in a dictionary template. Templates keep
// word order per language; the values are numbers, dates or
// identifiers — never user-visible copy — so they stay out of the
// dictionary.
export function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.split(`{${key}}`).join(String(value)),
    template,
  );
}

export function SectionIcon({ id }: { id: SectionId }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  switch (id) {
    case "overview":
      return (<svg {...common}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>);
    case "spiral-pass":
      return (<svg {...common}><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 10h19" /><path d="M6 15h4" /></svg>);
    case "score":
      return (<svg {...common}><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></svg>);
    case "developers":
      return (<svg {...common}><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /><path d="m13.5 5-3 14" /></svg>);
    case "security":
      return (<svg {...common}><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" /><path d="m9 12 2 2 4-4" /></svg>);
  }
}

/** One card of a section: title, optional action on the right, body. */
export function Panel({
  title,
  aside,
  children,
  className = "",
  id,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div className={`card dash-card dash-block ${className}`.trim()} id={id} tabIndex={id ? -1 : undefined}>
      <div className="dash-block-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </div>
  );
}

export type PillTone = "ok" | "warn" | "muted";

export function Pill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return <span className={`dash-pill ${tone}`}>{children}</span>;
}

export function Spinner({ on }: { on: boolean }) {
  return on ? <span className="spinner" aria-hidden="true" /> : null;
}

/** A part that failed to load: says so, and offers the retry. */
export function LoadFailed({
  tools,
  text,
  onRetry,
}: {
  tools: DashTools;
  text?: string;
  onRetry: () => void;
}) {
  const d = tools.dict.dashboard;
  return (
    <p className="dash-load-failed" role="status">
      {text ?? d.couldNotLoad}{" "}
      <button type="button" className="dash-inline-retry" onClick={onRetry}>
        {d.retry}
      </button>
    </p>
  );
}

export function LoadingRows({ label, rows = 2 }: { label: string; rows?: number }) {
  return (
    <div className="dash-loading-rows" role="status">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <span className="skeleton" key={i} aria-hidden="true" />
      ))}
    </div>
  );
}

/** A value shown to its owner to be copied: a key, credential or secret. */
export function SecretBox({
  tools,
  title,
  note,
  value,
  copyKey,
  copyLabel,
  copiedNotice,
  doneLabel,
  onDone,
  children,
}: {
  tools: DashTools;
  title: string;
  note: string;
  value: string;
  copyKey: string;
  copyLabel: string;
  copiedNotice: string;
  doneLabel?: string;
  onDone?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="dash-new-key" role="status">
      <p>
        <strong>{title}</strong>
        {note}
      </p>
      <code className="dash-new-key-value">{value}</code>
      <div className="dash-row-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => tools.copyText(value, copyKey, copiedNotice)}
        >
          {tools.copied === copyKey ? tools.dict.dashboard.copied : copyLabel}
        </button>
        {onDone ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>
            {doneLabel}
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}
