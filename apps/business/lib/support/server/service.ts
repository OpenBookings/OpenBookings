import { DRAFT_ATTRIBUTE, DRAFT_MARK } from "@openbookings/support/draft";
import {
  applySupportTicketStatus,
  claimSupportTicketDraft,
  dropSupportTicketDraft,
  getSupportContact,
  getSupportTicketDraft,
  insertSupportTicket,
  isSupportTicketStatus,
  markSupportTicketSeen,
  recordSupportTicketMessage,
  saveSupportContact,
  saveSupportTicketDraft,
  SUPPORT_DRAFT_MAX_AGE_MS,
  takeSupportTicketDraft,
  updateSupportTicketDraftAttributes,
  type SupportDraftAttributes,
  type SupportSenderType,
} from "@openbookings/db";
import {
  ClientApiError,
  clientApi,
  getConversationMeta,
  handOffToHuman,
  setConversationCustomAttributes,
  setConversationStatus,
  supportFlags,
} from "@openbookings/support";
import { aboutLines, type TicketAbout } from "@openbookings/support/about";
import { findCategory, SUPPORT_MESSAGE_MAX, type LinkedKind } from "../categories";
import { assigneeName, mapChatwootMessage, type ChatMessage } from "../chat";
import { attributePatch, safeReplayUrl, safeRoute } from "../safe-attributes";
import { structuredOpener, ticketTitle } from "../title";
import type { TicketWithMessages } from "../types";
import type { InboxHours } from "../working-hours";
import {
  defaultPropertyId,
  getTicketAccess,
  resolveFollowUp,
  resolveLinked,
  type SupportScope,
} from "./tickets";

/**
 * Host support's server-side operations. Each one authorizes the session
 * against the ticket (org, and opener for writes) *before* calling Chatwoot.
 * Errors that reach the host are short and safe to show; details go to the
 * server log.
 */

export class SupportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupportError";
  }
}

function senderTypeOf(message: ChatMessage): SupportSenderType {
  return message.kind === "host" ? "contact" : message.kind === "assistant" ? "agent_bot" : "user";
}

function logChatwootFailure(step: string, err: unknown) {
  console.error("[support] %s failed:", step, err instanceof ClientApiError ? `${err.status} ${err.message}` : err);
}

/**
 * The user's Chatwoot contact, created on their first ticket: identifier =
 * user id (signed with the inbox's HMAC), name and email. Also used for an
 * onboarding enquiry, before the user has an org.
 */
export async function ensureContact(scope: Pick<SupportScope, "userId" | "userName" | "userEmail">) {
  const existing = await getSupportContact(scope.userId);
  if (existing) return existing;
  const created = await clientApi.createContact({
    identifier: scope.userId,
    name: scope.userName,
    email: scope.userEmail,
  });
  return saveSupportContact({
    user_id: scope.userId,
    chatwoot_contact_id: created.contactId,
    source_id: created.sourceId,
    pubsub_token: created.pubsubToken,
  });
}

/** The signed-in user's websocket room token, if they have a contact yet. */
export async function pubsubTokenFor(userId: string): Promise<string | null> {
  return (await getSupportContact(userId))?.pubsub_token ?? null;
}

/** What a ticket is about, known before its first message. */
export type TicketDraftInput = {
  category: string;
  linkedType: LinkedKind | null;
  linkedId: string | null;
  followUpOf: string | null;
  route: string | null;
  replayUrl: string | null;
  appVersion: string | null;
};

export type CreateTicketInput = TicketDraftInput & { message: string };

type TicketContext = {
  category: NonNullable<ReturnType<typeof findCategory>>;
  linked: { type: LinkedKind; id: string; label: string; propertyId: string; about: string } | null;
  followUpOf: string | null;
  propertyId: string | null;
  /** Triage context for Chatwoot and the assistant, never asked of the host. No guest personal data. */
  attributes: SupportDraftAttributes;
};

/** A linked item as the support team sees it. The admin console has a page per booking, none per listing. */
function aboutOf(type: LinkedKind, id: string, text: string): TicketAbout {
  const admin = process.env.ADMIN_APP_URL?.trim().replace(/\/$/, "");
  return { text, url: admin && type === "booking" ? `${admin}/bookings/${id}` : null };
}

/** Check what the ticket is about against the org, and build its Chatwoot attributes. */
async function ticketContext(scope: SupportScope, input: TicketDraftInput): Promise<TicketContext> {
  const category = findCategory(input.category);
  if (!category) throw new SupportError("Pick a category.");

  // Linked items only where the category offers them, and only the org's own.
  let linked: TicketContext["linked"] = null;
  if (input.linkedType && input.linkedId) {
    if (category.linked !== input.linkedType) throw new SupportError("That item can't be linked to this category.");
    const found = await resolveLinked(scope, input.linkedType, input.linkedId);
    if (!found) throw new SupportError("We couldn't find that item in your account.");
    linked = { type: input.linkedType, id: input.linkedId.toLowerCase(), ...found };
  }
  const followUpOf = input.followUpOf ? await resolveFollowUp(scope, input.followUpOf) : null;
  if (input.followUpOf && !followUpOf) throw new SupportError("That ticket can't be followed up.");
  const propertyId = linked?.propertyId ?? (await defaultPropertyId(scope));

  const attributes: SupportDraftAttributes = { category: category.id, org_id: scope.orgId };
  if (propertyId) attributes.property_id = propertyId;
  if (linked) {
    attributes.linked_type = linked.type;
    attributes.linked_id = linked.id;
    // The same for people: Chatwoot shows these under Conversation Information.
    const about = aboutOf(linked.type, linked.id, linked.about);
    attributes.about = about.text;
    if (about.url) attributes.about_url = about.url;
  }
  if (followUpOf) attributes.follow_up_of = followUpOf;
  const route = safeRoute(input.route);
  if (route) attributes.route = route;
  if (input.appVersion) attributes.app_version = input.appVersion.slice(0, 64);
  const replayUrl = category.attachReplay ? safeReplayUrl(input.replayUrl) : null;
  if (replayUrl) attributes.replay_url = replayUrl;
  return { category, linked, followUpOf, propertyId, attributes };
}

/**
 * How long a change of a draft's topic or tag may take on its way to
 * Chatwoot (DRAFT_CLAIM_MS holds the draft for it, well past that).
 */
const DRAFT_CHANGE_TIMEOUT_MS = 10_000;
const DRAFT_CLAIM_MS = 60_000;

/** Close a conversation nobody will use, without failing the caller. */
async function discardConversation(sourceId: string, conversationId: number) {
  await clientApi.resolveConversation(sourceId, conversationId).catch((err) => logChatwootFailure("closing a draft", err));
}

/**
 * The host opened "New ticket": make sure they have a Chatwoot contact, so
 * the panel can listen for replies before the first message goes out.
 */
export async function prepareSupport(scope: SupportScope): Promise<{ pubsubToken: string }> {
  const contact = await ensureContact(scope);
  return { pubsubToken: contact.pubsub_token };
}

/**
 * The host picked a topic (or a tag) and is typing: have the Chatwoot
 * conversation ready with its attributes, so Send only posts the message.
 * One draft per user, reused by the next "New ticket".
 *
 * Only with the assistant on: then Chatwoot keeps a new conversation pending,
 * which doesn't notify or assign anyone. Never throws for Chatwoot trouble:
 * Send just creates the conversation itself, as it always could.
 */
export async function draftTicket(scope: SupportScope, input: TicketDraftInput): Promise<{ drafted: boolean }> {
  if (!supportFlags.assistantEnabled) return { drafted: false };
  const [context, contact, existing] = await Promise.all([
    ticketContext(scope, input),
    ensureContact(scope),
    getSupportTicketDraft(scope.userId),
  ]);

  // Marked as a draft until Send, so no ticket row appears for it before then.
  const draftAttributes = { ...context.attributes, ...DRAFT_MARK };
  const fresh =
    existing &&
    existing.organization_id === scope.orgId &&
    Date.now() - new Date(existing.created_at).getTime() < SUPPORT_DRAFT_MAX_AGE_MS;
  if (existing && fresh) {
    // Claimed first: Send (from any tab) leaves a draft alone while it's being
    // changed, so this change can't land on a ticket that's just been sent.
    // Not claimed: Send took it, or another tab is changing it; Send sets the
    // attributes it needs either way. The claim returns what's on the
    // conversation now, as another tab may have changed it since the read.
    const current = await claimSupportTicketDraft(scope.userId, existing.conversation_id, DRAFT_CLAIM_MS);
    if (!current) return { drafted: false };
    const patch = attributePatch(current, draftAttributes);
    try {
      if (patch) {
        await setConversationCustomAttributes(existing.conversation_id, patch, {
          signal: AbortSignal.timeout(DRAFT_CHANGE_TIMEOUT_MS),
        });
      }
      await updateSupportTicketDraftAttributes(scope.userId, existing.conversation_id, draftAttributes);
      return { drafted: true };
    } catch (err) {
      logChatwootFailure("updating a draft", err);
      if ((await dropSupportTicketDraft(scope.userId)) !== null) {
        await discardConversation(contact.source_id, existing.conversation_id);
      }
      return { drafted: false };
    }
  }
  if (existing && (await dropSupportTicketDraft(scope.userId)) !== null) {
    await discardConversation(contact.source_id, existing.conversation_id);
  }

  try {
    const conversation = await clientApi.createConversation(contact.source_id, draftAttributes);
    if (conversation.status !== "pending") {
      // No assistant on the inbox after all: an empty open conversation would
      // sit in the team's queue. Close it; Send creates its own.
      await discardConversation(contact.source_id, conversation.id);
      return { drafted: false };
    }
    await saveSupportTicketDraft(scope.userId, {
      organizationId: scope.orgId,
      conversationId: conversation.id,
      attributes: draftAttributes,
    });
    return { drafted: true };
  } catch (err) {
    logChatwootFailure("drafting a conversation", err);
    return { drafted: false };
  }
}

/**
 * Open a ticket: post its first message to the conversation drafted while
 * the host typed, or to a new one, then write the local row. Nothing is
 * half-created: the row is only written once Chatwoot holds the
 * conversation and its first message. A new conversation every time (never
 * appended, never deduped).
 */
export async function createTicket(
  scope: SupportScope,
  input: CreateTicketInput,
): Promise<TicketWithMessages & { pubsubToken: string }> {
  const message = input.message.trim();
  if (message.length > SUPPORT_MESSAGE_MAX) {
    throw new SupportError(`Keep the message under ${SUPPORT_MESSAGE_MAX} characters.`);
  }
  const assistant = supportFlags.assistantEnabled;
  const [context, contact] = await Promise.all([ticketContext(scope, input), ensureContact(scope)]);
  // Taken only once the input checks out, so a refused send keeps the draft.
  // A draft is only a head start: if it can't be read, send without one.
  const draft = assistant
    ? await takeSupportTicketDraft(scope.userId, scope.orgId).catch((err) => {
        console.error("[support] reading the draft failed:", err);
        return null;
      })
    : null;
  const { category, linked, followUpOf, propertyId, attributes } = context;

  // A draft's attributes need a call before the message only when the host
  // changed something since the last one went out (the assistant reads them
  // with the message). Taking off the draft mark alone can go alongside it.
  let conversation: { id: number; status: string } | null = null;
  let unmark: Promise<void> = Promise.resolve();
  if (draft) {
    const patch = attributePatch(draft.attributes, attributes);
    const changed = Object.keys(patch ?? {}).filter((key) => key !== DRAFT_ATTRIBUTE);
    try {
      if (changed.length > 0) {
        await setConversationCustomAttributes(draft.conversation_id, patch!);
      } else if (patch) {
        unmark = setConversationCustomAttributes(draft.conversation_id, patch).catch((err) =>
          logChatwootFailure("removing the draft mark", err),
        );
      }
      conversation = { id: draft.conversation_id, status: "pending" };
    } catch (err) {
      logChatwootFailure("updating a draft before sending", err);
      await discardConversation(contact.source_id, draft.conversation_id);
    }
  }
  if (!conversation) {
    // The public create stores the attributes (verified on 4.18), so no second
    // call as the agent is needed.
    conversation = await clientApi.createConversation(contact.source_id, attributes);
  }

  let status = isSupportTicketStatus(conversation.status) ? conversation.status : "open";
  if (!assistant && status === "pending") {
    // No assistant: straight to the support team.
    await setConversationStatus(conversation.id, "open")
      .then(() => {
        status = "open";
      })
      .catch((err) => logChatwootFailure("opening the conversation", err));
  }

  let first: ChatMessage | null;
  try {
    const raw = await clientApi.createMessage(contact.source_id, conversation.id, {
      content: message || structuredOpener({ category: category.id, linkedLabel: linked?.label }),
    });
    first = mapChatwootMessage(raw);
    await unmark;
  } catch (err) {
    // An empty conversation helps nobody: close it, and leave no local row.
    logChatwootFailure("posting the first message", err);
    await discardConversation(contact.source_id, conversation.id);
    throw new SupportError("We couldn't start the chat. Please try again.");
  }

  const now = new Date();
  const ticketId = await insertSupportTicket({
    organizationId: scope.orgId,
    propertyId,
    openedByUserId: scope.userId,
    conversationId: conversation.id,
    category: category.id,
    linkedType: linked?.type ?? null,
    linkedId: linked?.id ?? null,
    followUpOf,
    title: ticketTitle({ category: category.id, linkedLabel: linked?.label, message }),
    status,
    lastMessage: first ? { at: new Date(first.createdAt), preview: first.content, sender: "contact" } : null,
  });
  await markSupportTicketSeen(ticketId, scope.userId, now);

  const access = await getTicketAccess(scope, ticketId);
  if (!access) throw new SupportError("We couldn't open the new ticket.");
  return { ticket: access.ticket, messages: first ? [first] : [], pubsubToken: contact.pubsub_token };
}

/**
 * A ticket and its messages, straight from Chatwoot. Also brings the local
 * row up to date (status, last message), so the list stays right even if a
 * webhook was missed.
 */
export async function loadTicket(scope: SupportScope, ticketId: string): Promise<TicketWithMessages> {
  const access = await getTicketAccess(scope, ticketId);
  if (!access) throw new SupportError("Ticket not found.");
  if (!access.openerSourceId) {
    return { ticket: access.ticket, messages: [] };
  }
  const [raw, conversation, meta] = await Promise.all([
    clientApi.listMessages(access.openerSourceId, access.conversationId),
    clientApi.getConversation(access.openerSourceId, access.conversationId),
    // Best effort: without it the panel names whoever replied last.
    getConversationMeta(access.conversationId).catch(() => null),
  ]);
  const messages = raw.map(mapChatwootMessage).filter((m): m is ChatMessage => m !== null);

  let changed = false;
  if (conversation.status !== access.ticket.status && isSupportTicketStatus(conversation.status)) {
    changed = await applySupportTicketStatus(access.conversationId, conversation.status);
  }
  const last = messages.at(-1);
  if (last) {
    changed =
      (await recordSupportTicketMessage(access.conversationId, {
        at: new Date(last.createdAt),
        content: last.content,
        sender: senderTypeOf(last),
      })) !== null || changed;
  }
  const ticket = changed ? ((await getTicketAccess(scope, ticketId))?.ticket ?? access.ticket) : access.ticket;
  return { ticket: { ...ticket, assignee: assigneeName(meta) }, messages };
}

async function writableTicket(scope: SupportScope, ticketId: string) {
  const access = await getTicketAccess(scope, ticketId);
  if (!access) throw new SupportError("Ticket not found.");
  if (!access.canWrite || !access.openerSourceId) throw new SupportError("Only the person who opened this ticket can reply.");
  return access as typeof access & { openerSourceId: string };
}

/** Post a host message. Refused on resolved tickets: Chatwoot would reopen them. */
export async function sendMessage(
  scope: SupportScope,
  ticketId: string,
  input: { content: string },
): Promise<ChatMessage> {
  const content = input.content.trim();
  if (!content) throw new SupportError("Write a message first.");
  if (content.length > SUPPORT_MESSAGE_MAX) {
    throw new SupportError(`Keep the message under ${SUPPORT_MESSAGE_MAX} characters.`);
  }

  const access = await writableTicket(scope, ticketId);
  // Chatwoot is the authority on status; our row can lag a webhook.
  const conversation = await clientApi.getConversation(access.openerSourceId, access.conversationId);
  if (conversation.status === "resolved" || access.ticket.status === "resolved") {
    if (access.ticket.status !== "resolved") await applySupportTicketStatus(access.conversationId, "resolved");
    throw new SupportError("This ticket is resolved. Open a new ticket to continue.");
  }

  const raw = await clientApi.createMessage(access.openerSourceId, access.conversationId, { content });
  const message = mapChatwootMessage(raw);
  if (!message) throw new SupportError("The message was sent but couldn't be shown. Reload to see it.");
  await recordSupportTicketMessage(access.conversationId, {
    at: new Date(message.createdAt),
    content: message.content,
    sender: "contact",
  });
  await markSupportTicketSeen(access.ticket.id, scope.userId);
  return message;
}

export async function resolveTicket(scope: SupportScope, ticketId: string): Promise<void> {
  const access = await writableTicket(scope, ticketId);
  if (access.ticket.status === "resolved") return;
  await clientApi.resolveConversation(access.openerSourceId, access.conversationId);
  await applySupportTicketStatus(access.conversationId, "resolved");
}

/**
 * "Talk to a person" and "No" to the answer check: the same hand-off the
 * bot's escalate_to_human uses.
 */
export async function requestPerson(scope: SupportScope, ticketId: string, reason: "asked" | "not_answered"): Promise<void> {
  const access = await writableTicket(scope, ticketId);
  if (access.ticket.status !== "pending") return;
  const { linked } = access.ticket;
  // Never costs the host their hand-off: without the hotel's name, the label says which item it is.
  const found = linked && (await resolveLinked(scope, linked.type, linked.id).catch(() => null));
  const note = [
    "**Hand-off from the support panel**",
    "",
    ...aboutLines(linked && aboutOf(linked.type, linked.id, found?.about ?? linked.label)),
    reason === "asked" ? "The host pressed “Talk to a person”." : "The host said the assistant's answer didn't help.",
  ].join("\n");
  await handOffToHuman(access.conversationId, note, reason === "asked" ? "asked_for_person" : "not_answered");
  await applySupportTicketStatus(access.conversationId, "open");
}

export async function setTyping(scope: SupportScope, ticketId: string, on: boolean): Promise<void> {
  const access = await writableTicket(scope, ticketId);
  await clientApi.toggleContactTyping(access.openerSourceId, access.conversationId, on);
}

export async function markSeen(scope: SupportScope, ticketId: string): Promise<void> {
  const access = await getTicketAccess(scope, ticketId);
  if (!access) return;
  await markSupportTicketSeen(access.ticket.id, scope.userId);
  // Read receipts for the support team only make sense from the opener.
  if (access.canWrite && access.openerSourceId) {
    await clientApi.updateContactLastSeen(access.openerSourceId, access.conversationId).catch((err) =>
      logChatwootFailure("updating last seen", err),
    );
  }
}

let hoursCache: { at: number; value: InboxHours | null } | null = null;
const HOURS_TTL_MS = 10 * 60 * 1000;

/** The inbox's working hours, cached for ten minutes per server instance. */
export async function inboxHours(): Promise<InboxHours | null> {
  if (hoursCache && Date.now() - hoursCache.at < HOURS_TTL_MS) return hoursCache.value;
  try {
    const info = await clientApi.getInboxInfo();
    hoursCache = { at: Date.now(), value: { timezone: info.timezone, workingHours: info.workingHours } };
  } catch (err) {
    logChatwootFailure("loading working hours", err);
    hoursCache = { at: Date.now(), value: null };
  }
  return hoursCache.value;
}
