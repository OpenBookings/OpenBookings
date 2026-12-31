import { ROY_STEP_ATTRIBUTE, type RoyStep } from "@openbookings/support/roy-step";
import { setConversationCustomAttributes } from "../chatwoot/client";
import { trace } from "../trace";

const TIMEOUT_MS = 3_000;

/**
 * Puts Roy's step on the conversation, one call at a time. A step that is over
 * before its turn comes is skipped, so the status never runs behind. Never throws.
 */
export function stepReporter(conversationId: number, send = setConversationCustomAttributes): (step: RoyStep) => Promise<unknown> {
  let wanted: RoyStep | null = null;
  let sent: RoyStep | null = null;
  let sending: Promise<void> | null = null;
  const run = async () => {
    while (wanted !== sent) {
      sent = wanted;
      await send(conversationId, { [ROY_STEP_ATTRIBUTE]: sent }, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch((err) =>
        trace("process", "showing the step failed", { err: String(err) }),
      );
    }
    sending = null;
  };
  return async (step) => {
    wanted = step;
    if (!sending && wanted !== sent) sending = run();
    await sending;
  };
}
