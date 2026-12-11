/**
 * Why the assistant handed a host ticket to the support team, as a fixed code.
 *
 * The bot (and the business app, for "Talk to a person") posts one public
 * message per hand-off with the code in its `content_attributes`; the support
 * panel draws that message as the "Roy passed this on" line with the reason
 * under it. A code, never the model's own words: the escalation reason the
 * model writes is for the team (it can quote tool output, and a chat can steer
 * it), so it stays in the private note.
 *
 * Safe for client components: no environment, no network.
 */
export const HANDOFF_REASONS = [
  /** The host asked for a person (in the chat or with "Talk to a person"). */
  "asked_for_person",
  /** The host answered "No" to "Did this answer your question?". */
  "not_answered",
  /** The host needs something changed; the assistant can only look things up. */
  "needs_action",
  /** A dispute, a chargeback or a large refund: always a person. */
  "dispute",
  /** A lookup the answer needed failed. */
  "lookup_failed",
  /** The answer stated an amount no lookup returned, so it was held back. */
  "check_amount",
  /** The assistant couldn't work out an answer. */
  "cant_answer",
  /** The assistant is switched off, over its limits, or the model failed. */
  "unavailable",
  /**
   * A hotel below the room minimum asked about joining, from onboarding. Never
   * the assistant's: the ticket is created with a person already on it.
   */
  "small_hotel_enquiry",
] as const;

export type HandoffReason = (typeof HANDOFF_REASONS)[number];

/** The line under "Roy passed this on". */
export const HANDOFF_REASON_TEXT: Record<HandoffReason, string> = {
  asked_for_person: "You asked for a person.",
  not_answered: "You said his answer didn't help.",
  needs_action: "This needs someone who can make changes.",
  dispute: "Disputes and large refunds always go to a person.",
  lookup_failed: "One of his lookups didn't work, so a person will check it.",
  check_amount: "He wasn't sure of an amount, so a person will check it.",
  cant_answer: "He couldn't find the answer.",
  unavailable: "He can't answer right now.",
  small_hotel_enquiry: "Enquiries from smaller hotels always go to a person.",
};

/** The key in a message's `content_attributes` that marks a hand-off. */
export const HANDOFF_ATTRIBUTE = "openbookings_handoff";

/** `content_attributes` for a hand-off message. */
export function handoffAttributes(reason: HandoffReason): Record<string, unknown> {
  return { [HANDOFF_ATTRIBUTE]: { reason } };
}

/** Text of the hand-off message: what the team sees in Chatwoot, and the fallback anywhere the marker is lost. */
export function handoffText(reason: HandoffReason): string {
  return `Roy passed this on to the support team. ${HANDOFF_REASON_TEXT[reason]}`;
}

/**
 * The hand-off a message marks, or null for an ordinary message. An unknown
 * code (a newer bot) still counts as a hand-off, without a reason.
 */
export function readHandoff(contentAttributes: unknown): { reason: HandoffReason | null } | null {
  if (!contentAttributes || typeof contentAttributes !== "object") return null;
  const marker = (contentAttributes as Record<string, unknown>)[HANDOFF_ATTRIBUTE];
  if (!marker || typeof marker !== "object") return null;
  const reason = (marker as { reason?: unknown }).reason;
  return { reason: (HANDOFF_REASONS as readonly unknown[]).includes(reason) ? (reason as HandoffReason) : null };
}
