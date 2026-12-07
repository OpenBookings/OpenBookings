/**
 * Every line that tells the host they're talking to an AI, in one place
 * (EU AI Act Article 50 transparency). Get the wording checked once and keep
 * it here; components import these instead of writing their own.
 *
 * One name, "AI assistant", everywhere the assistant appears, always with
 * the same sparkle icon (components/support/ai-marker.tsx):
 *  - before the first message: the intake callout;
 *  - on every message it writes: the group header;
 *  - while it has the ticket: the status badge and the line under the composer;
 *  - in the ticket list: the sender of the last message;
 *  - for screen readers: its activity announcements.
 * People on the team are always shown by name with "Support team".
 */
export const AI_COPY = {
  /** The assistant's name, wherever it appears. */
  name: "AI assistant",
  /** Intake callout, shown before the ticket is sent. */
  intakeTitle: "You'll start with our AI assistant",
  intakeBody:
    "It looks up your bookings and payments and our help pages, and it can make mistakes. You can ask for a person at any time.",
  /** Line under the composer while the assistant handles the ticket. */
  composerAssistant: "AI assistant · can make mistakes",
  talkToPerson: "Talk to a person",
  /** Line under the composer once people have the ticket. */
  composerTeam: "With the support team",
  /** Label for messages from people on the support team. */
  teamLabel: "Support team",
} as const;

/** Intake footer when the assistant is switched off. */
export const TEAM_ONLY_DISCLOSURE = "Our support team will reply here.";

export const ORB_LABELS = {
  searching: "Looking into it…",
  composing: "Writing a reply…",
  stalled: "Still working on it…",
} as const;

/** Who wrote a ticket's last message, as support_tickets.last_message_sender stores it. */
export type LastMessageSender = "contact" | "agent_bot" | "user";

/** "AI assistant: …", "You: …", "Support team: …" in front of a ticket's last message. */
export function lastMessagePrefix(sender: LastMessageSender | null): string | null {
  if (sender === "agent_bot") return AI_COPY.name;
  if (sender === "contact") return "You";
  if (sender === "user") return AI_COPY.teamLabel;
  return null;
}
