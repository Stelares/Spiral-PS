import type { AttentionItem } from "@/lib/dashboard-status";
import type { Dictionary } from "@/lib/i18n";
import type { SectionId } from "./types";
import { fill } from "./ui";

export interface AttentionCopy {
  /** Changes when the state changes, which is what makes the bell item "new" again. */
  id: string;
  title: string;
  body: string;
  section: SectionId;
}

/** Words for one attention item, shared by the overview list and the bell. */
export function attentionCopy(
  item: AttentionItem,
  d: Dictionary["dashboard"],
  formatDate: (value: string | null | undefined) => string | null,
): AttentionCopy {
  const n = d.notifications;
  const day = formatDate(item.date);
  const date = day ?? n.soon;
  switch (item.kind) {
    case "human-check-expired":
      return { id: `human-check-expired-${date}`, title: n.humanCheckExpiredTitle, body: fill(n.humanCheckExpiredBody, { date }), section: "overview" };
    case "human-check-expiring":
      return { id: `human-check-expiring-${date}`, title: n.humanCheckExpiringTitle, body: fill(n.humanCheckExpiringBody, { date }), section: "overview" };
    case "seal-grandfathered":
      return {
        id: `seal-grandfathered-${item.date ?? "soon"}`,
        title: n.grandfatheredTitle,
        body: day ? fill(n.grandfatheredBodyWithDate, { date: day }) : n.grandfatheredBody,
        section: "overview",
      };
    case "score-stale":
      return { id: "score-stale", title: n.scoreStaleTitle, body: n.scoreStaleBody, section: "score" };
    case "score-partial":
      return { id: "score-partial", title: n.scorePartialTitle, body: n.scorePartialBody, section: "score" };
    case "session-expiring":
      return { id: `session-expiring-${date}`, title: n.sessionExpiringTitle, body: fill(n.sessionExpiringBody, { date }), section: "security" };
    case "recovery-none":
      return { id: "recovery-none", title: n.recoveryNoneTitle, body: n.recoveryNoneBody, section: "security" };
    case "recovery-low":
      return { id: `recovery-low-${item.count}`, title: n.recoveryLowTitle, body: fill(n.recoveryLowBody, { n: item.count ?? 0 }), section: "security" };
    case "single-method":
      return { id: "single-method", title: n.singleMethodTitle, body: n.singleMethodBody, section: "security" };
    case "pass-private":
      return { id: "pass-private", title: n.passPrivateTitle, body: n.passPrivateBody, section: "spiral-pass" };
    case "pass-no-handle":
      return { id: "pass-no-handle", title: n.passNoHandleTitle, body: n.passNoHandleBody, section: "spiral-pass" };
  }
}
