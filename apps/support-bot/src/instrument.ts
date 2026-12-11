/**
 * Sentry for the support bot: errors, traces and logs. Imported first by
 * src/index.ts, so errors from every later import are captured. Without
 * `SENTRY_DSN` it stays off (local runs, tests).
 *
 * What reaches Sentry:
 *  - errors a request or task throws, and the failures the bot swallows on
 *    purpose (recording usage, the hand-off notice), reported where they
 *    happen (src/observability.ts, reportError);
 *  - a trace per request and a span per bot turn, with the conversation id,
 *    outcome, model, queue delay and retry count as attributes, so a slow or
 *    retried turn is one search away;
 *  - one summary log line per turn.
 *
 * Never message text: no request bodies or headers, no prompts or replies,
 * no tool results, no query data, no local variables (`dataCollection`
 * below). Errors go as a copy with only their class name, a cleaned message
 * and stack frames (src/redact.ts), never their other properties, and
 * `beforeSend` cleans whatever reaches Sentry another way. No console output
 * either: `console.error` arguments can hold the agent loop's tool log.
 * Conversation and event ids only, which lead to the conversation in Chatwoot
 * for someone who may read it.
 */
import * as Sentry from "@sentry/bun";
import { safeMessage } from "./redact";

const dsn = process.env.SENTRY_DSN?.trim();

/** 0–1, default 1: the bot handles few requests, so every one is traced. */
function tracesSampleRate(): number {
  const raw = process.env.SENTRY_TRACES_SAMPLE_RATE?.trim();
  const rate = raw ? Number(raw) : 1;
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : 1;
}

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT?.trim() || (process.env.NODE_ENV === "production" ? "production" : "development"),
    // The commit the image was built from (Dockerfile, GIT_SHA): the same
    // value the root endpoint reports, so an error names the code it came from.
    release: process.env.GIT_SHA?.trim() || undefined,
    tracesSampleRate: tracesSampleRate(),
    // Logs are on by default in this SDK; only Sentry.logger calls send any
    // (src/observability.ts), console output never does.
    // Collect nothing a message could be in. This SDK collects most of it by
    // default, and webhooks, tasks, prompts, query parameters and local
    // variables all carry guests' and hosts' messages or personal data.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    // Console lines as breadcrumbs would carry console.error arguments.
    beforeBreadcrumb: (breadcrumb) => (breadcrumb.category === "console" ? null : breadcrumb),
    // Backstop for anything that reaches Sentry without reportError, such as
    // an unhandled rejection: no request data at all, and cleaned messages.
    beforeSend(event) {
      if (event.request) {
        event.request = { method: event.request.method, url: event.request.url?.split("?")[0] };
      }
      delete event.extra;
      for (const value of event.exception?.values ?? []) {
        if (value.value) value.value = safeMessage(value.value);
      }
      if (event.message) event.message = safeMessage(event.message);
      if (event.logentry?.message) event.logentry = { message: safeMessage(event.logentry.message) };
      return event;
    },
  });
}
