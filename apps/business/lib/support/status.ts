/**
 * Host-facing words for Chatwoot statuses. `snoozed` is internal to the
 * support team and always reads as "With support team".
 */

import { AI_COPY } from "./copy";

export type TicketStatus = "pending" | "open" | "snoozed" | "resolved";

const STATUS_LABELS: Record<TicketStatus, string> = {
  pending: `With ${AI_COPY.name}`,
  open: "With support team",
  snoozed: "With support team",
  resolved: "Resolved",
};

/** Label when the assistant is switched off: nobody waits "with assistant". */
export function statusLabel(status: TicketStatus, assistantEnabled = true): string {
  if (status === "pending" && !assistantEnabled) return STATUS_LABELS.open;
  return STATUS_LABELS[status];
}
