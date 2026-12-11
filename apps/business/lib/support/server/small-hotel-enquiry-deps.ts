import { insertSupportTicket, markSupportTicketSeen } from "@openbookings/db";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { clientApi, handOffToHuman, setConversationStatus } from "@openbookings/support";
import { ensureContact } from "./service";
import type { SmallHotelEnquiryDeps } from "./small-hotel-enquiry";
import { supportScope } from "./tickets";

/**
 * The organisation an onboarding enquiry is filed under: the one the support
 * panel would use for this session (membership re-checked), or null. Null
 * for a host still setting up their first hotel, and for the shared demo
 * organisation, whose owners must not see someone's enquiry.
 */
export async function enquiryOrgId(session: Parameters<typeof supportScope>[0]): Promise<string | null> {
  const scope = await supportScope(session);
  if (!scope || scope.orgId === DEMO_ORG_ID) return null;
  return scope.orgId;
}

/** Chatwoot and the database, for openSmallHotelEnquiry. */
export function smallHotelEnquiryDeps(host: { userId: string; name: string; email: string }): SmallHotelEnquiryDeps {
  return {
    contact: () => ensureContact({ userId: host.userId, userName: host.name, userEmail: host.email }),
    createConversation: (sourceId, attributes) => clientApi.createConversation(sourceId, attributes),
    setConversationStatus: (conversationId, status) => setConversationStatus(conversationId, status),
    createMessage: (sourceId, conversationId, message) => clientApi.createMessage(sourceId, conversationId, message),
    handOffToHuman,
    resolveConversation: (sourceId, conversationId) => clientApi.resolveConversation(sourceId, conversationId),
    saveTicket: async (row) => {
      const ticketId = await insertSupportTicket(row);
      // The host wrote it, so it is not unread for them.
      await markSupportTicketSeen(ticketId, host.userId);
    },
  };
}
