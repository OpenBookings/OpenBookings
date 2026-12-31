import type { RoyStep } from "@openbookings/support/roy-step";

/**
 * Every line that tells the host they're talking to an AI, in one place
 * (EU AI Act Article 50 transparency). Get the wording checked once and keep
 * it here; components import these instead of writing their own.
 *
 * The assistant is called Roy, and his name never appears without saying he
 * is an AI (EU AI Act Art. 50; the Commission's guidelines name support
 * chatbots, and a character or picture never discloses on its own):
 *  - before the first message: the line under the new ticket's message box;
 *  - at the top of the chat: his name pill with an "AI" tag;
 *  - on every message he writes: the group header;
 *  - while he has the ticket: the status badge and the line under the composer;
 *  - in the ticket list: the sender of the last message;
 *  - for screen readers: his status announcements.
 * People on the team are always shown by name with "Support team".
 */
export const AI_COPY = {
  /** The assistant's name, wherever it appears. */
  name: "Roy",
  /** What he is, said next to his name. */
  role: "AI assistant",
  /** Name and role together: message headers and announcements. */
  label: "Roy · AI assistant",
  /** Line under the message box: before the first message, and while the assistant handles the ticket. */
  composerAssistant: "Roy · AI assistant · can make mistakes",
  talkToPerson: "Talk to a person",
  /** Label for messages from people on the support team. */
  teamLabel: "Support team",
} as const;

/** Under the new ticket's message box when the assistant is switched off. */
export const TEAM_ONLY_DISCLOSURE = "Our support team will reply here.";

/** The status line under Roy's name for each step of a message. */
export const ROY_STEP_STATUS: Record<RoyStep, string> = {
  read: "Reading your message…",
  booking: "Looking up the booking…",
  payment: "Checking the payment…",
  amounts: "Working out the amounts…",
  help: "Searching the help docs…",
  write: "Writing a reply…",
  check: "Checking the answer…",
};

/** The status line under Roy's name: what he is doing right now. */
export const ROY_STATUS = {
  ready: "Here to help",
  waiting: "Waiting for your message",
  searching: "Looking into it…",
  composing: ROY_STEP_STATUS.write,
  stalled: "Still working on it…",
  answered: "Answered",
  /** Under a person's name in the pill when nothing is waiting on them: what they are. */
  team: "Business support team",
  /** The team has it but nobody is named yet (the pill's top line already says "Business support team"). */
  teamOnIt: "Looking after your ticket",
  /** A person is typing (their name is the line above). */
  personTyping: "Typing…",
  resolved: "Ticket resolved",
} as const;

/** Who wrote a ticket's last message, as support_tickets.last_message_sender stores it. */
export type LastMessageSender = "contact" | "agent_bot" | "user";

/** "Roy (AI): …", "You: …", "Support team: …" in front of a ticket's last message. */
export function lastMessagePrefix(sender: LastMessageSender | null): string | null {
  if (sender === "agent_bot") return `${AI_COPY.name} (AI)`;
  if (sender === "contact") return "You";
  if (sender === "user") return AI_COPY.teamLabel;
  return null;
}
