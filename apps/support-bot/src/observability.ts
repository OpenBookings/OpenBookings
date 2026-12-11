import * as Sentry from "@sentry/bun";
import type { Context, MiddlewareHandler } from "hono";

/**
 * Sentry around the bot's requests and turns (set up in src/instrument.ts).
 * All of it is a no-op while Sentry is off. Ids only, never message text.
 */

/** One trace per request, in its own scope so tags never leak between requests. */
export const sentryRequests: MiddlewareHandler = (c, next) =>
  Sentry.withIsolationScope(() =>
    Sentry.startSpan(
      // The path without its query: every route here is a fixed path.
      { name: `${c.req.method} ${c.req.path}`, op: "http.server", forceTransaction: true },
      async (span) => {
        await next();
        Sentry.setHttpStatus(span, c.res.status);
      },
    ),
  );

/**
 * A request that threw: report it, then answer 500 so Chatwoot or QStash
 * retries (each handler is idempotent).
 */
export function reportRequestError(err: Error, c: Context): Response {
  Sentry.captureException(err, { tags: { route: c.req.path } });
  console.warn("Request %s %s failed: %s", c.req.method, c.req.path, err.message);
  return c.text("Internal Server Error", 500);
}

/**
 * One bot turn, as a span: which conversation, how long it waited in the
 * queue (webhook to task, retries included) and which delivery this is.
 * Errors inside are tagged with the same ids.
 */
export function withTurn<T>(
  turn: { eventId: string; conversationId: number; audience: string; queuedAt?: number; retried: number },
  run: () => Promise<T>,
): Promise<T> {
  Sentry.setTags({ conversation_id: turn.conversationId, event_id: turn.eventId, audience: turn.audience });
  const queueDelayMs = typeof turn.queuedAt === "number" ? Math.max(0, Date.now() - turn.queuedAt) : undefined;
  return Sentry.startSpan(
    {
      name: "support turn",
      op: "queue.process",
      attributes: {
        "support.conversation_id": turn.conversationId,
        "support.event_id": turn.eventId,
        "support.audience": turn.audience,
        "messaging.message.retry.count": turn.retried,
        ...(queueDelayMs !== undefined ? { "messaging.message.receive.latency": queueDelayMs } : {}),
      },
    },
    run,
  );
}

/** How a turn ended: on its span, and as one log line to search and chart. */
export function turnFinished(summary: {
  eventId: string;
  conversationId: number;
  outcome: string;
  model: string | null;
  modelCalls: number;
  toolCalls: number;
  latencyMs: number;
}): void {
  const attributes = {
    "support.event_id": summary.eventId,
    "support.conversation_id": summary.conversationId,
    "support.outcome": summary.outcome,
    "support.model": summary.model ?? "none",
    "support.model_calls": summary.modelCalls,
    "support.tool_calls": summary.toolCalls,
    "support.latency_ms": summary.latencyMs,
  };
  Sentry.getActiveSpan()?.setAttributes(attributes);
  Sentry.logger.info("support turn finished", attributes);
}
