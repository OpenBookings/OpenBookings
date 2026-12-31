import type { RoyStep } from "@openbookings/support/roy-step";
import type { ChatMessage } from "./chat";
import { ROY_STATUS, ROY_STEP_STATUS } from "./copy";
import type { TicketStatus } from "./status";

/** After this long without assistant activity, offer a person (proposal: 30 s). */
export const SILENT_ASSISTANT_MS = 30_000;

/** What Roy's bell acts out. Motion only ever reports work, never a mood. */
export type RoyMood = "rest" | "search" | "write" | "stall" | "answer";

/**
 * Who sits at the top of the chat and what they're doing: Roy while the
 * assistant has the ticket, the support team once people have it.
 */
export type Presence =
  | { who: "roy"; mood: RoyMood; status: string; offerPerson: boolean }
  | { who: "team"; name: string | null; status: string };

/** Only a message Chatwoot has stored can reach the assistant or the team. */
function stored(message: ChatMessage | undefined): boolean {
  return message?.state === "sent" && message.chatwootId !== null;
}

function lastPersonName(messages: ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.kind === "person") return m.senderName;
  }
  return null;
}

export function presence(input: {
  assistantEnabled: boolean;
  status: TicketStatus;
  messages: ChatMessage[];
  botTyping: boolean;
  /** Roy's step; only counts while he is typing. */
  botStep: RoyStep | null;
  personTyping: string | null;
  /** Who the ticket is assigned to in Chatwoot. */
  assignee: string | null;
  /** The ticket went from the assistant to people at some point. */
  handedOff: boolean;
  lastHostAt: number | null;
  waitEstimate: string;
  now: number;
}): Presence {
  const roy = (mood: RoyMood, status: string, offerPerson = false): Presence => ({ who: "roy", mood, status, offerPerson });
  const withAssistant = input.assistantEnabled && input.status === "pending";
  // A hand-off line is not something anyone said.
  const last = input.messages.findLast((m) => !m.handoff);

  if (input.status === "resolved") {
    return input.assistantEnabled && !input.handedOff
      ? roy("rest", ROY_STATUS.resolved)
      : { who: "team", name: input.assignee ?? lastPersonName(input.messages), status: ROY_STATUS.resolved };
  }
  if (input.personTyping) {
    return { who: "team", name: input.personTyping, status: ROY_STATUS.personTyping };
  }

  if (withAssistant) {
    if (input.botTyping) {
      const { botStep } = input;
      if (botStep === null || botStep === "write") return roy("write", ROY_STATUS.composing);
      return roy("search", ROY_STEP_STATUS[botStep]);
    }
    if (!last) return roy("rest", ROY_STATUS.ready);
    if (last.kind === "assistant") return roy("answer", ROY_STATUS.answered);
    if (last.kind !== "host") return roy("rest", ROY_STATUS.ready);
    // While the message is still on its way (or failed), nobody pretends to look.
    if (!stored(last)) return roy("rest", ROY_STATUS.waiting);
    const silentFor = input.lastHostAt === null ? 0 : input.now - input.lastHostAt;
    if (silentFor >= SILENT_ASSISTANT_MS) return roy("stall", ROY_STATUS.stalled, true);
    return roy("search", ROY_STATUS.searching);
  }

  const awaiting = last?.kind === "host" && stored(last);
  const name = input.assignee ?? lastPersonName(input.messages);
  return {
    who: "team",
    name,
    status: awaiting ? `Replies ${input.waitEstimate}` : name ? ROY_STATUS.team : ROY_STATUS.teamOnIt,
  };
}
