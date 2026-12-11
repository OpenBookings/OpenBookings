import { z } from "zod";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { supportPreview, type NewSupportTicket } from "@openbookings/db";
import type { HandoffReason } from "@openbookings/support/handoff-reason";

/**
 * "Tell us about your hotel" (P11): a hotel below MIN_HOTEL_ROOMS becomes a
 * host support ticket that a person answers. Roy never does: the
 * conversation is handed to the support team before the host's message is in
 * it, and the bot only answers conversations that are still `pending`.
 *
 * No imports with side effects (environment, database), so the tests run on
 * fakes; `actions.ts` wires in Chatwoot and the database.
 */

/** The form on the welcome screen and the hotel step. */
export const smallHotelEnquirySchema = z.object({
  rooms: z.number().int().min(1).max(2000),
  city: z.string().trim().min(1, "City is required").max(120),
  message: z.string().trim().max(2000).default(""),
});
export type SmallHotelEnquiry = z.infer<typeof smallHotelEnquirySchema>;

/** Who asked, as the support panel names a host, and what onboarding knows so far. */
export type EnquiryHost = {
  userId: string;
  name: string;
  email: string;
  hotelName?: string | null;
  /** The hotel's country code, from the hotel step. */
  country?: string | null;
  legalName?: string | null;
};

/** The category the ticket is filed under; `source` in its attributes says where it came from. */
const CATEGORY = "other";
const HANDOFF_REASON: HandoffReason = "small_hotel_enquiry";

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

function countryName(code: string | null | undefined): string | null {
  const value = code?.trim();
  if (!value) return null;
  try {
    return regionNames.of(value.toUpperCase()) ?? value;
  } catch {
    return value;
  }
}

/** The ticket's title and the host's first message. Plain text, as the host's own messages are. */
export function renderSmallHotelEnquiry(
  enquiry: SmallHotelEnquiry,
  host: EnquiryHost,
): { title: string; message: string } {
  const title = `Small hotel enquiry: ${enquiry.rooms} rooms in ${enquiry.city}`;
  const place = [enquiry.city, countryName(host.country)].filter(Boolean).join(", ");
  const lines = [
    "Small hotel enquiry",
    "",
    ...(host.hotelName?.trim() ? [`Hotel: ${host.hotelName.trim()}`] : []),
    `Rooms: ${enquiry.rooms} (the minimum is ${MIN_HOTEL_ROOMS})`,
    `City: ${place}`,
    `Name: ${host.name}`,
    `Email: ${host.email}`,
    ...(host.legalName?.trim() ? [`Company: ${host.legalName.trim()}`] : []),
    "",
    enquiry.message || "(No message.)",
  ];
  return { title, message: lines.join("\n") };
}

/** The internal note with the hand-off: why no assistant, and how to answer. */
function teamNote(host: EnquiryHost, orgId: string | null): string {
  const how = orgId
    ? "The host can read and answer this ticket in OpenBookings Business, and gets an email when you reply."
    : `The host has no organisation yet, so they can't see this conversation in OpenBookings Business and get no reply email from it. Answer by email to ${host.email}.`;
  return [
    "**Small hotel enquiry from onboarding**",
    "",
    `A hotel below the ${MIN_HOTEL_ROOMS}-room minimum asked to join. These always go to a person; the assistant does not answer them.`,
    "",
    how,
  ].join("\n");
}

export type SmallHotelEnquiryDeps = {
  /** The host's Chatwoot contact, as the support panel creates it (identifier = user id). */
  contact: () => Promise<{ source_id: string }>;
  createConversation: (sourceId: string, attributes: Record<string, string>) => Promise<{ id: number; status: string }>;
  setConversationStatus: (conversationId: number, status: "open") => Promise<void>;
  createMessage: (sourceId: string, conversationId: number, message: { content: string }) => Promise<unknown>;
  handOffToHuman: (conversationId: number, note: string, reason: HandoffReason) => Promise<void>;
  resolveConversation: (sourceId: string, conversationId: number) => Promise<void>;
  /** The local ticket row, so the host sees it in the support panel. Only with an org. */
  saveTicket: (row: NewSupportTicket) => Promise<void>;
};

/**
 * Open the enquiry as a host support ticket with a person on it.
 *
 * 1. The conversation is created and set `open` (with the support team)
 *    first. Should that fail, nothing of the host's is posted and the
 *    conversation is closed: a message in a `pending` conversation is Roy's.
 * 2. The host's message: the enquiry.
 * 3. The hand-off: an internal note and the "passed on" line with its fixed
 *    reason, as every hand-off. Best effort, like the ticket row after it: the
 *    enquiry is already in the team's queue.
 *
 * `orgId`: the host's verified organisation, or null during onboarding
 * before there is one. Without it there is no ticket row (a ticket belongs to
 * an org), so the host can't see it in the app and the team answers by email.
 */
export async function openSmallHotelEnquiry(
  input: { enquiry: SmallHotelEnquiry; host: EnquiryHost; orgId: string | null },
  deps: SmallHotelEnquiryDeps,
): Promise<{ conversationId: number }> {
  const { enquiry, host, orgId } = input;
  const { title, message } = renderSmallHotelEnquiry(enquiry, host);

  const contact = await deps.contact();
  const attributes: Record<string, string> = { category: CATEGORY, source: HANDOFF_REASON };
  if (orgId) attributes.org_id = orgId;
  const conversation = await deps.createConversation(contact.source_id, attributes);

  try {
    await deps.setConversationStatus(conversation.id, "open");
    await deps.createMessage(contact.source_id, conversation.id, { content: message });
  } catch (err) {
    await deps.resolveConversation(contact.source_id, conversation.id).catch(() => {});
    throw err;
  }
  const postedAt = new Date();

  await deps.handOffToHuman(conversation.id, teamNote(host, orgId), HANDOFF_REASON).catch((err) => {
    console.error("[support] small hotel enquiry: hand-off note on %d failed", conversation.id, err);
  });

  if (orgId) {
    await deps
      .saveTicket({
        organizationId: orgId,
        propertyId: null,
        openedByUserId: host.userId,
        conversationId: conversation.id,
        category: CATEGORY,
        linkedType: null,
        linkedId: null,
        followUpOf: null,
        title,
        status: "open",
        lastMessage: { at: postedAt, preview: supportPreview(message), sender: "contact" },
      })
      .catch((err) => {
        // The support webhook backfills the row from the org_id attribute.
        console.error("[support] small hotel enquiry: ticket row for %d failed", conversation.id, err);
      });
  }
  return { conversationId: conversation.id };
}
