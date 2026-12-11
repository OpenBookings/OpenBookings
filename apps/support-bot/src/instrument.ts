/**
 * Sentry for the support bot: errors, traces and logs. Imported first by
 * src/index.ts, so errors from every later import are captured. Without
 * `SENTRY_DSN` it stays off (local runs, tests).
 *
 * What reaches Sentry:
 *  - every `console.error`, as an event: the bot swallows some failures on
 *    purpose (recording usage, the hand-off notice) and logs them, and those
 *    are exactly the ones nobody would otherwise see;
 *  - unhandled errors in a request or task (src/observability.ts);
 *  - a trace per request and a span per bot turn, with the conversation id,
 *    outcome, model, queue delay and retry count as attributes, so a slow or
 *    retried turn is one search away;
 *  - warnings and errors as logs, plus one summary log line per turn.
 *
 * Never message text: no request bodies or headers, no prompts or replies,
 * no tool results, no query data, no local variables (`dataCollection`
 * below, plus `beforeSend` as a backstop). Conversation and event ids only, which lead to the conversation in
 * Chatwoot for someone who may read it.
 */
import * as Sentry from "@sentry/bun";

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
    // Logs (Sentry.logger and the console integration below) are on by default in this SDK.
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
    integrations: [
      Sentry.captureConsoleIntegration({ levels: ["error"] }),
      Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] }),
    ],
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.query_string;
      }
      return event;
    },
  });
}
