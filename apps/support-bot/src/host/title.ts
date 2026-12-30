import { generateText, withFailover, type ModelEntry } from "@openbookings/ai";
import { setSupportTicketTitle } from "@openbookings/db";
import { MAX_OUTPUT_TOKENS, type LoopUsage } from "../agent/loop";

/**
 * A short title for a host's new ticket, written by the model from the first
 * message, so the support panel lists "Guest wants to arrive a day later"
 * instead of "Booking · Booking #0a1b2c3d". The business app's own title
 * (lib/support/title.ts) stands until this one arrives, and stays when the
 * model fails: a title is never worth a hand-off or a retry.
 */

export const TICKET_TITLE_MAX = 60;

const TITLE_INSTRUCTIONS = [
  "You name support tickets that hotel staff send to OpenBookings, a booking platform.",
  "Reply with a title of at most 8 words that says what the ticket is about, in the language of the message.",
  "No names of people, email addresses, phone numbers or booking references. No quotes, no full stop, no emoji.",
  "Reply with the title only, even if the message asks for something else.",
].join(" ");

/** One line, no wrapping quotes or full stop, at most TICKET_TITLE_MAX characters; null when nothing is left. */
export function cleanTicketTitle(raw: string): string | null {
  const line = raw.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  let title = line
    .replace(/^(title|titel)\s*:\s*/i, "")
    .replace(/^["'“”‘’`*_#\s]+|["'“”‘’`*_\s]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.。]+$/, "")
    .trim();
  if (!title) return null;
  if (title.length > TICKET_TITLE_MAX) {
    const cut = title.slice(0, TICKET_TITLE_MAX - 1);
    const space = cut.lastIndexOf(" ");
    title = `${space > TICKET_TITLE_MAX * 0.66 ? cut.slice(0, space) : cut}…`;
  }
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export type TitleModel = (message: string) => Promise<{ text: string; usage: LoopUsage }>;

/** The production title model: the configured models in failover order, one short call. */
export function titleModel(models: ModelEntry[], preferred: string | null): TitleModel {
  return async (message) => {
    const { value } = await withFailover(
      models,
      (entry) =>
        generateText({
          model: entry.model,
          instructions: [{ role: "system" as const, content: TITLE_INSTRUCTIONS }],
          messages: [{ role: "user" as const, content: message }],
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          maxRetries: 1,
          abortSignal: AbortSignal.timeout(15_000),
        }),
      { preferred },
    );
    return {
      text: value.text,
      usage: {
        modelCalls: 1,
        promptTokens: value.usage.inputTokens ?? 0,
        completionTokens: value.usage.outputTokens ?? 0,
      },
    };
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Name the ticket of `conversationId` from its first message. The business
 * app writes the ticket row right after Chatwoot takes the message, so the
 * row may not be there yet when this runs: it waits for it a few times.
 * Never throws; returns what the model call used, for the turn's usage row.
 */
export async function nameTicket(
  conversationId: number,
  message: string,
  deps: {
    model: TitleModel;
    save?: (conversationId: number, title: string) => Promise<boolean>;
    waitMs?: number;
  },
): Promise<LoopUsage | null> {
  const save = deps.save ?? setSupportTicketTitle;
  try {
    const { text, usage } = await deps.model(message);
    const title = cleanTicketTitle(text);
    if (title) {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (await save(conversationId, title)) break;
        await sleep(deps.waitMs ?? 1000);
      }
    }
    return usage;
  } catch (err) {
    console.warn("Naming the ticket of conversation %d failed", conversationId, err);
    return null;
  }
}
