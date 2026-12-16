import { takeStaleSupportTicketDrafts } from "@openbookings/db";
import { ClientApiError, setConversationStatus, supportFlags } from "@openbookings/support";

/**
 * Close the conversations made ahead of a first message that nobody sent
 * (see draftTicket in ./service): drafts unused for 30 minutes are resolved
 * in Chatwoot and forgotten. Run by the nightly host-retention cron; the next
 * "New ticket" of the same host reuses a fresh draft before that. The empty
 * conversation itself goes with the support retention job, like any other.
 */
export async function closeStaleSupportDrafts(): Promise<number> {
  if (!supportFlags.chatEnabled) return 0;
  const ids = await takeStaleSupportTicketDrafts();
  for (const id of ids) {
    await setConversationStatus(id, "resolved").catch((err) =>
      console.error(
        "[support] closing a stale draft failed:",
        err instanceof ClientApiError ? `${err.status} ${err.message}` : err,
      ),
    );
  }
  return ids.length;
}
