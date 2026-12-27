"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";

export interface NotificationItem {
  /** Stable id derived from real account state; stored locally once read. */
  id: string;
  title: string;
  body: string;
  /** Dashboard section to open, or a plain link when there is no section. */
  section?: string;
  href?: string;
  tone?: "lime" | "muted";
}

export interface NotificationLabels {
  title: string;
  unreadOne: string;
  unreadOtherA: string;
  unreadOtherB: string;
  accountStatus: string;
  empty: string;
  foot: string;
}

const READ_KEY = "spiral-notifications-read-v1";

function BellIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

/**
 * Notification bell for the dashboard top bar (mobile) and the dashboard
 * head (desktop). Items are derived from the real, current account state
 * by the caller — there is no notification history, no fake counts and
 * no push. The unread badge only appears for items whose id has not been
 * seen before; opening the panel marks the current items as read in
 * localStorage (ids only, nothing sensitive). Real push notifications
 * (device permission + server) are a later phase.
 */
export default function NotificationsBell({
  items,
  onNavigate,
  labels,
}: {
  items: NotificationItem[];
  onNavigate?: (section: string) => void;
  labels: NotificationLabels;
}) {
  const [open, setOpen] = useState(false);
  const [readIds, setReadIds] = useState<string[] | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  // Read state is local-only; load after mount so SSR/first paint never
  // flashes a badge that was already dismissed.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(READ_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReadIds(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
    } catch {
      setReadIds([]);
    }
    // The dashboard mounts two bells (mobile bar + desktop head, one
    // hidden by CSS); keep their read state in sync.
    const onSync = (event: Event) => {
      const detail = (event as CustomEvent<string[]>).detail;
      if (Array.isArray(detail)) setReadIds(detail);
    };
    window.addEventListener("spiral-notifications-read", onSync);
    return () => window.removeEventListener("spiral-notifications-read", onSync);
  }, []);

  const unread =
    readIds === null ? 0 : items.filter((item) => !readIds.includes(item.id)).length;

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    setOpen(true);
    // Opening the panel is reading it: persist current ids (capped).
    const merged = Array.from(
      new Set([...(readIds ?? []), ...items.map((item) => item.id)]),
    ).slice(-50);
    setReadIds(merged);
    window.dispatchEvent(
      new CustomEvent<string[]>("spiral-notifications-read", { detail: merged }),
    );
    try {
      window.localStorage.setItem(READ_KEY, JSON.stringify(merged));
    } catch {
      // Private mode etc.: badge simply returns next visit.
    }
  };

  // Esc closes; focus lands in the panel on open and returns to the bell.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const activate = (item: NotificationItem) => {
    setOpen(false);
    if (item.section && onNavigate) onNavigate(item.section);
  };

  return (
    <div className="notif" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`notif-bell${open ? " open" : ""}`}
        aria-label={
          unread > 0
            ? unread === 1
              ? labels.unreadOne
              : `${labels.unreadOtherA}${unread}${labels.unreadOtherB}`
            : labels.title
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        <BellIcon />
        {unread > 0 ? (
          <span className="notif-badge" aria-hidden="true">
            {unread}
          </span>
        ) : null}
      </button>
      {open ? (
          <div
            ref={panelRef}
            id={panelId}
            className="notif-panel"
            role="dialog"
            aria-label={labels.title}
            tabIndex={-1}
          >
            <div className="notif-head">
              <strong>{labels.title}</strong>
              <span className="mono notif-head-note">{labels.accountStatus}</span>
            </div>
            {items.length === 0 ? (
              <p className="notif-empty">
                {labels.empty}
              </p>
            ) : (
              <ul className="notif-list">
                {items.map((item) => {
                  const inner = (
                    <>
                      <span
                        className={`notif-dot${item.tone === "muted" ? " muted" : ""}`}
                        aria-hidden="true"
                      />
                      <span className="notif-item-text">
                        <strong>{item.title}</strong>
                        <span>{item.body}</span>
                      </span>
                      <span className="notif-chevron" aria-hidden="true">→</span>
                    </>
                  );
                  return (
                    <li key={item.id}>
                      {item.href && !item.section ? (
                        <Link
                          className="notif-item"
                          href={item.href}
                          onClick={() => setOpen(false)}
                        >
                          {inner}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          className="notif-item"
                          onClick={() => activate(item)}
                        >
                          {inner}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="notif-foot">
              {labels.foot}
            </p>
          </div>
      ) : null}
    </div>
  );
}
