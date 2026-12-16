import { forgetSupportTicketDrafts, staleSupportTicketDrafts } from "@openbookings/db";
import { setConversationStatus, supportFlags } from "@openbookings/support";

/**
 * How long a draft whose conversation won't close is tried again, night
 * after night. After that its row goes anyway: the empty conversation stays
 * pending (no one is notified) until the support retention job removes it.
 */
export const SUPPORT_DRAFT_GIVE_UP_MS = 7 * 24 * 60 * 60 * 1000;

type Deps = {
  enabled: () => boolean;
  stale: typeof staleSupportTicketDrafts;
  close: (conversationId: number) => Promise<void>;
  forget: typeof forgetSupportTicketDrafts;
};

const defaults: Deps = {
  enabled: () => supportFlags.chatEnabled,
  stale: staleSupportTicketDrafts,
  close: (conversationId) => setConversationStatus(conversationId, "resolved"),
  forget: forgetSupportTicketDrafts,
};

/**
 * Close the conversations made ahead of a first message that nobody sent
 * (see draftTicket in ./service): drafts unused for 30 minutes are resolved
 * in Chatwoot and then forgotten. Run by the nightly host-retention cron; the
 * next "New ticket" of the same host reuses a fresh draft before that. The
 * empty conversation itself goes with the support retention job, like any
 * other.
 *
 * A row is only forgotten once Chatwoot has closed its conversation, so a
 * failed close is tried again the next night (for up to a week). `failed`
 * counts this run's failed closes, for the cron to report.
 */
export async function closeStaleSupportDrafts(
  deps: Deps = defaults,
  now: Date = new Date(),
): Promise<{ closed: number; failed: number }> {
  if (!deps.enabled()) return { closed: 0, failed: 0 };
  const stale = await deps.stale(now);
  const forget: number[] = [];
  let closed = 0;
  let failed = 0;
  for (const draft of stale) {
    try {
      await deps.close(draft.conversationId);
      forget.push(draft.conversationId);
      closed += 1;
    } catch (err) {
      failed += 1;
      const givingUp = now.getTime() - draft.createdAt.getTime() > SUPPORT_DRAFT_GIVE_UP_MS;
      if (givingUp) forget.push(draft.conversationId);
      console.error(
        `[support] closing stale draft ${draft.conversationId} failed${givingUp ? " for a week; giving up" : "; trying again tomorrow"}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
  await deps.forget(forget, now);
  return { closed, failed };
}
