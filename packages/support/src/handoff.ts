import { postHandoffMessage, postPrivateNote, setConversationStatus } from "./application";
import type { HandoffReason } from "./handoff-reason";

/**
 * Hand a conversation from the assistant to the support team: an internal
 * note saying why, then status `open` so it lands in the team's queue.
 *
 * The one hand-off implementation. The support bot calls it when its rules or
 * the model escalate; the business app calls it when the host presses
 * "Talk to a person" or answers "No" to "Did this answer your question?".
 *
 * With a `hostReason` (host tickets), it then posts the public hand-off line
 * the support panel shows. Best effort: the hand-off itself has happened, and
 * a retry would post the note twice.
 */
export async function handOffToHuman(
  conversationId: number,
  note: string,
  hostReason?: HandoffReason,
): Promise<void> {
  await postPrivateNote(conversationId, note);
  await setConversationStatus(conversationId, "open");
  if (hostReason) {
    await postHandoffMessage(conversationId, hostReason).catch((err) => {
      console.error("Hand-off line on conversation %d failed", conversationId, err);
    });
  }
}
