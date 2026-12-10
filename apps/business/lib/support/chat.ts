/**
 * The support chat's message model, shared by the server (which maps
 * Chatwoot's REST payloads) and the browser (which maps websocket events and
 * keeps optimistic copies). Pure.
 *
 * Who wrote a message decides how it is labelled, and the host must always be
 * able to tell the assistant from a person (EU AI Act Art. 50): so the kind
 * comes from Chatwoot's sender type, never from content.
 */

import { ASSISTANT_CARD_COPY, readCard, type AssistantCard } from "@openbookings/support/assistant-card";
import { HANDOFF_REASON_TEXT, readHandoff, type HandoffReason } from "@openbookings/support/handoff-reason";

type ChatSenderKind = "host" | "assistant" | "person";

export type ChatAttachment = {
  id: number;
  kind: "image" | "file";
  url: string;
  thumbUrl: string | null;
  name: string;
  size: number | null;
};

export type ChatMessage = {
  /** `cw:<chatwoot id>` once stored, `tmp:<uuid>` while optimistic. */
  key: string;
  chatwootId: number | null;
  kind: ChatSenderKind;
  content: string;
  /** Epoch milliseconds. */
  createdAt: number;
  senderName: string | null;
  attachments: ChatAttachment[];
  state: "sending" | "sent" | "failed";
  /**
   * The assistant's hand-off line (shown as "Roy passed this on", not as a
   * message), with its reason when the code is one this app knows.
   */
  handoff?: { reason: HandoffReason | null };
  /**
   * A fixed card from the assistant (e.g. payouts are in Stripe): `content`
   * is the card's message from this app's copy, and the panel draws its
   * question and buttons under it.
   */
  card?: AssistantCard;
};

/** The fields of a Chatwoot message (REST or websocket) this reads. */
export type RawChatwootMessage = {
  id: number;
  content?: string | null;
  message_type: number | string;
  created_at: number | string;
  private?: boolean;
  content_attributes?: unknown;
  sender?: { name?: string | null; available_name?: string | null; type?: string | null } | null;
  sender_type?: string | null;
  attachments?: Array<{
    id: number;
    file_type?: string | null;
    data_url?: string | null;
    thumb_url?: string | null;
    file_size?: number | null;
  }> | null;
};

function messageType(raw: number | string): number {
  if (typeof raw === "number") return raw;
  return { incoming: 0, outgoing: 1, activity: 2, template: 3 }[raw] ?? -1;
}

function normalizedSender(raw: RawChatwootMessage): string {
  return (raw.sender?.type ?? raw.sender_type ?? "").toLowerCase().replace(/[^a-z]/g, "");
}

function toMillis(value: number | string): number {
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

function attachmentName(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).at(-1);
    return last ? decodeURIComponent(last) : "Attachment";
  } catch {
    return "Attachment";
  }
}

/** Only http(s) URLs ever reach an `href` or `src`. */
function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Map a Chatwoot message for display. Returns null for anything the host must
 * not see or that isn't conversation: private notes (even if the API returns
 * one), activity lines and templates. The resolve line comes from the
 * ticket's own timestamp; hand-off lines from the assistant's marked hand-off
 * messages, or the ticket's timestamp for older tickets (see `timeline`).
 */
export function mapChatwootMessage(raw: RawChatwootMessage): ChatMessage | null {
  if (raw.private === true) return null;
  const type = messageType(raw.message_type);
  if (type !== 0 && type !== 1) return null;

  let kind: ChatSenderKind;
  let senderName: string | null = null;
  let handoff: ChatMessage["handoff"];
  let card: AssistantCard | undefined;
  if (type === 0) {
    kind = "host";
  } else {
    const sender = normalizedSender(raw);
    if (sender === "agentbot") {
      kind = "assistant";
      // Only the assistant's own messages can be a hand-off line.
      handoff = readHandoff(raw.content_attributes) ?? undefined;
      card = readCard(raw.content_attributes) ?? undefined;
    } else {
      // A person, or an automated system message with no sender: either way
      // not the AI, so never labelled as the assistant.
      kind = "person";
      senderName = raw.sender?.available_name?.trim() || raw.sender?.name?.trim() || null;
    }
  }

  const attachments: ChatAttachment[] = [];
  for (const a of raw.attachments ?? []) {
    const url = safeUrl(a.data_url);
    if (!url) continue;
    attachments.push({
      id: a.id,
      kind: a.file_type === "image" ? "image" : "file",
      url,
      thumbUrl: safeUrl(a.thumb_url),
      name: attachmentName(url),
      size: typeof a.file_size === "number" ? a.file_size : null,
    });
  }

  return {
    key: `cw:${raw.id}`,
    chatwootId: raw.id,
    kind,
    // A card's words come from this app, not the stored text (which also
    // carries the question, drawn with the buttons instead).
    content: card ? ASSISTANT_CARD_COPY[card].message : (raw.content ?? ""),
    createdAt: toMillis(raw.created_at),
    senderName,
    attachments,
    state: "sent",
    ...(handoff ? { handoff } : {}),
    ...(card ? { card } : {}),
  };
}

/**
 * Merge incoming stored messages into the list by Chatwoot id. A stored host
 * message also replaces the optimistic copy with the same text (the websocket
 * can deliver it before the POST that created it returns).
 */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byKey = new Map(current.map((m) => [m.key, m]));
  for (const message of incoming) {
    if (message.kind === "host" && !byKey.has(message.key)) {
      const optimistic = [...byKey.values()].find(
        (m) => m.chatwootId === null && m.state === "sending" && m.content === message.content,
      );
      if (optimistic) byKey.delete(optimistic.key);
    }
    byKey.set(message.key, message);
  }
  return [...byKey.values()].sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key));
}

type ActivityItem = { type: "activity"; key: string; text: string; detail?: string; at: number };

export type TimelineItem =
  | { type: "group"; key: string; kind: ChatSenderKind; senderName: string | null; messages: ChatMessage[] }
  | ActivityItem;

const GROUP_WINDOW_MS = 5 * 60 * 1000;

/**
 * The ticket's own hand-off time and a hand-off message this close to it are
 * the same hand-off (the bot posts the message right after the status change).
 */
const SAME_HANDOFF_MS = 60_000;

export const HANDOFF_LINE = "Roy passed this on";

/**
 * Messages grouped by sender (consecutive, within 5 minutes), with the
 * hand-off and resolve lines placed at their time. Every hand-off message
 * becomes a line with its reason; the ticket's `handedOffAt` adds one only
 * for a hand-off that has no message (older tickets, or the moment between
 * the status change and the message arriving).
 */
export function timeline(
  messages: ChatMessage[],
  ticket: { handedOffAt: number | null; resolvedAt: number | null; status: string },
): TimelineItem[] {
  const activities: ActivityItem[] = [];
  const handoffs = messages.filter((m) => m.handoff);
  if (ticket.handedOffAt && !handoffs.some((m) => Math.abs(m.createdAt - ticket.handedOffAt!) <= SAME_HANDOFF_MS)) {
    activities.push({ type: "activity", key: "handoff", text: HANDOFF_LINE, at: ticket.handedOffAt });
  }
  for (const m of handoffs) {
    const reason = m.handoff!.reason;
    activities.push({
      type: "activity",
      key: `handoff:${m.key}`,
      text: HANDOFF_LINE,
      ...(reason ? { detail: HANDOFF_REASON_TEXT[reason] } : {}),
      at: m.createdAt,
    });
  }
  if (ticket.status === "resolved" && ticket.resolvedAt) {
    activities.push({ type: "activity", key: "resolved", text: "Ticket resolved", at: ticket.resolvedAt });
  }
  activities.sort((a, b) => a.at - b.at);

  const items: TimelineItem[] = [];
  let ai = 0;
  for (const message of messages) {
    if (message.handoff) continue;
    while (ai < activities.length && activities[ai]!.at <= message.createdAt) items.push(activities[ai++]!);
    const last = items.at(-1);
    const lastMessage = last?.type === "group" ? last.messages.at(-1) : undefined;
    if (
      last?.type === "group" &&
      last.kind === message.kind &&
      last.senderName === message.senderName &&
      lastMessage &&
      message.createdAt - lastMessage.createdAt <= GROUP_WINDOW_MS
    ) {
      last.messages.push(message);
    } else {
      items.push({ type: "group", key: message.key, kind: message.kind, senderName: message.senderName, messages: [message] });
    }
  }
  while (ai < activities.length) items.push(activities[ai++]!);
  return items;
}

/** The latest message, when the assistant wrote it as an answer or a card (a hand-off line is neither). */
export function lastAssistantMessage(messages: ChatMessage[]): ChatMessage | null {
  const last = messages.at(-1);
  return last?.kind === "assistant" && !last.handoff ? last : null;
}

/**
 * The person a Chatwoot conversation is assigned to, by the name they show
 * customers, from its `meta` (agent API or a `conversation.updated` event).
 * Nobody, an Agent Bot or anything unexpected: null.
 */
export function assigneeName(meta: unknown): string | null {
  if (!meta || typeof meta !== "object") return null;
  const m = meta as { assignee_type?: unknown; assignee?: unknown };
  if (m.assignee_type !== undefined && m.assignee_type !== "User") return null;
  if (!m.assignee || typeof m.assignee !== "object") return null;
  const a = m.assignee as { available_name?: unknown; name?: unknown };
  const name = typeof a.available_name === "string" && a.available_name.trim() ? a.available_name : a.name;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}
