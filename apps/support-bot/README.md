# support-bot

The middle layer between Chatwoot (guest support inbox) and a language model
(Mistral by default, see [Language models](#language-models)) for OpenBookings: verifies Chatwoot webhooks, runs a grounded function-calling
loop against real reservation/payment data, and posts replies (or escalates
to a human) back into the conversation.

## Flow

```
Guest message → Chatwoot (status: pending) → POST /webhooks/chatwoot
  → verify X-Chatwoot-Signature (+ timestamp) → dedupe (processed_events)
  → enqueue QStash task → 200
QStash → POST /tasks/process-conversation (signature-verified)
  → context from support_context_cache (fallback: Chatwoot messages API)
  → model loop (the conversation's model from AI_MODELS, max 5 tool iterations)
      tools: get_reservation · get_payment_status · get_cancellation_policy · search_help · escalate_to_human
  → status still "pending"? (a person may have taken over) → final text → Create Message API
  |  escalation → private note + status "open" + public hand-off line (guests)
```

The webhook ignores messages in conversations that aren't `pending`: once a
person has the conversation, the bot stays out of it. The task checks the
live status again before it calls the model and before it posts.

Chatwoot signs `{X-Chatwoot-Timestamp}.{raw_body}`, not the body alone, and
sends the digest as `sha256=<hex>`. Binding the timestamp is what makes the
signature non-replayable, so `src/chatwoot/signature.ts` also rejects
requests outside a 5-minute window.

**Host tickets** (the Business support inbox, `CHATWOOT_BUSINESS_INBOX_ID`)
take the same pipeline with a separate agent: `src/host/` has its own prompt
and tools (`get_booking`, `get_payment_status`, `calculate`, `search_help`, `point_to_stripe`,
`escalate_to_human`), scoped
in SQL to the properties the host can read. The host is identified by the
Chatwoot contact identifier (their business user id, HMAC-verified when the
contact was created). A booking comes with the rules it was made under and the
buttons the host still has for it (`src/host/actions.ts`). Each turn reads the
ticket's last 20 messages back from Chatwoot, so the assistant knows what a
colleague told the host. Guest tools never see a host conversation, and the
reverse. Host tickets are only answered while `SUPPORT_CHAT_ENABLED` and
`SUPPORT_ASSISTANT_ENABLED` are both on. An API-channel message from any
other inbox is dropped rather than treated as a guest.

**The room** (`src/host/room/`). A host turn has its own steps around the shared
loop. One model call reads the message into a form (`reading.ts`): each question, its
kind, the booking and what happened. Code then fills the room through the host tools
(`room.ts`): bookings with their own rules, the calculation, the payment and numbered
help passages. What needs no model, code answers: a booking it can't find, a request
for a person, a payout question, only some of the rooms. Roy writes from the room and
can still call tools. The room is built again for every message and never stored. When
the host writes again before the answer is sent, that turn stops (`superseded`) and
the newest message's turn answers everything, unless that message got no turn (over the host's
limit, or its task never started). Roy keeps his own list of models that just failed: his
calls get less time than a guest's.

**The check** (`src/host/room/`). Roy writes placeholders for calculated lines,
buttons and links; `place.ts` puts the real ones in and adds the lines of a
calculation he left out. `checks.ts` then stops an amount, percentage, date or number
of nights that isn't in the room, a link or button that isn't, an answer without its
source, and an offer to do something for the host. What is left goes to a second model
(`second-reader.ts`): does the room fit the question, does the room support every
sentence, is every question answered, does it go against a colleague? A rejected reply
goes back to Roy with the reason, at most twice; a room about something else is read
again once. After that nothing goes out: a person gets the ticket, with the question,
the booking, the calculation and the rejected answer in the note. The same goes when no
model can write, or when there is no verdict. Model calls are streamed, only to see whether the
model is still at work: one that sends nothing for 10 seconds, goes quiet for 5 or takes
over 30 counts as failed, and what it wrote so far is dropped. No try starts after 40
seconds, and at 90 a person takes over. Meanwhile the panel shows Roy's step (`roy_step`
on the conversation, `src/host/step-reporter.ts`). `support_bot_turns` keeps the kinds of question, the
number of tries and the checks that rejected one, as codes.

**Calculator** (`src/host/calculator.ts`). `calculate` takes a booking and a
situation (left early, no-show, cancellation, a refund of an amount), never loose
numbers, and returns finished lines in the host's language (`fact-lines.ts`, EN/NL/DE/FR)
for the assistant to copy. The bot holds no refund rule: `settle` in
`@openbookings/db/booking-lifecycle` and `commissionBack` in `@openbookings/stripe/fees`
sit next to the code that moves the money and are tested against it.

`POST /webhooks/business-support` is a second account webhook with its own
secret. It keeps `support_tickets` current for the business app and
schedules a reply email (10 min later, at most one per ticket per hour, no
message content). See `packages/support/README.md` for the full host-support
setup.

**Knowledge and scope** (`src/knowledge/`, `src/agent/scope.ts`).
`search_help` is a keyword search (BM25, in memory) over the texts that bind
each audience: hosts get the Business help docs and the current Host
Agreement, guests the current Terms of Service and Privacy Policy (English).
There are no guest help docs yet. The files are read from the repository at
startup (the Dockerfile copies them in, CI rebuilds the image when they
change), and a missing one fails the boot. Each passage comes with a link,
versioned for legal texts, so what the bot read is what the link shows.

Keyword search matches words, not meaning: a host who writes "transferred"
finds nothing where the docs say "payout". Two things make up for that. The
host assistant gets the docs' contents (every page title and its section
headings, about 900 tokens, `KnowledgeIndex.contents()`) as a second system
message, the same on every turn so the prompt cache keeps it, and searches
with those words. And both assistants search again with other words before
they decide the docs don't cover a question.

Both prompts share the same scope rules: answer only about OpenBookings,
refuse anything else in one sentence without escalating, answer "how does it
work" questions only from `search_help` passages, link every passage used,
and for legal passages name the section and say the linked text is what
applies. An off-topic question finds no passage, so there is nothing to
answer from.

Every hand-off in a guest conversation ends with a fixed public line
(`src/handoff-message.ts`, in EN/NL/DE/FR by the guest's language) saying a
person will reply there. It is never model-written, so it can't promise a
refund or a time. Host tickets don't get it: the business panel already shows
the hand-off.

**Partial answers.** `escalate_to_human` takes an optional `reply`: the part
of the message the model can answer. It is posted as the assistant's own
message before the hand-off, after the same amount check as any reply; if it
fails the check, the hand-off goes ahead without it and the note says why.

**Cards** (`packages/support/src/assistant-card.ts`). Some questions get a
fixed message instead of an answer. The host's `point_to_stripe` tool ends the
turn with the `stripe_payouts` card: payouts live in the host's own Stripe
account, which the bot can't see. The bot posts the card's text with
`openbookings_card` in `content_attributes` (plus any partial answer first);
the business panel draws the message, "Still got a question about payouts?"
and the buttons **Speak to a person** and **Close ticket** from its own copy.
The ticket stays `pending`, with the assistant, and the turn is recorded as
`redirected`. Like `escalate_to_human`, card tools never run: the loop turns
the call into the outcome, and only a profile that lists the tool in `cards`
can end a turn that way (guests have none).

Limits per turn: each message is cut to 2,000 characters before the model sees
it, a model answer is capped at 2,800 characters (a cut-off answer hands off rather
than posting half a sentence), and a model call times out after 30 seconds
with a few quick retries. If the model still fails, the turn moves to the next
configured model; if every model fails, the guest is handed to a person
instead of the queue retrying in silence.

## Language models

The bot reaches models only through `@openbookings/ai` (`packages/ai`), which
builds them from `AI_MODELS`, an ordered list of `<provider>:<model>`:

```
AI_MODELS=mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct
```

Host tickets can have their own lists: `AI_HOST_MODELS` for reading and answering, and
`AI_HOST_CHECK_MODELS` for the second reader. Each is `AI_MODELS` when unset. The guest
assistant always uses `AI_MODELS`. The second reader runs with high thinking
(`CHECK_THINKING`) on Mistral models that have the choice.

**One conversation, one model.** A turn goes to the model the conversation's
last turn used (`support_bot_turns.model_ref`), or to the first in the list
for a new conversation. Every call within a turn stays on that model: models
don't accept each other's tool-call ids. When the model fails with a 429, a
5xx, a timeout, a dropped connection or a refused key (401/403, logged as an
error), the whole turn runs again on the next model, which is safe because
every tool is a read-only lookup, and the conversation stays there. Other
errors (a 400) would fail on any model and hand off at once. A model that
failed is skipped for a minute in this process. The tokens a failed attempt
used still count toward the limits.

Mistral's prompt cache (`promptCacheKey`) applies to `mistral:` models only;
while another model answers, turns cost more.

When the production container starts, it calls each model in `AI_MODELS` once
(`src/model-check.ts`). A model that refuses the call or doesn't hand off when
asked is reported to Sentry as `Model check failed for <model>`; the bot starts
anyway.

Before a model goes into `AI_MODELS`:

1. `bun run scripts/check-models.ts --model <provider>:<model>`: key, tool
   schemas, a lookup, and a hand-off (`escalate_to_human`) when asked for a
   person. A model that won't hand off fails.
2. `bun run eval:live --model <provider>:<model> --repeat 3`, and read the
   answers.
3. For openbookings.co: the provider is a processor of the conversations.
   List it in the Privacy Policy (a new dated version) and, if it is a new
   service provider, in the Host Agreement, before it goes live.

**Limits and usage** (`src/limits.ts`, table `support_bot_turns`, migrations
0063, 0064, 0066, 0067, 0082). Every message the bot takes on gets a row: conversation,
Chatwoot contact id, outcome (`reply`, `redirected` for a card, `escalated`, …),
the hand-off code when it went to a person, model (as the provider named it,
and as configured in `model_ref`), model calls, tokens (and how many of the
prompt tokens the provider served from its cache), tool calls, help searches
and how many found nothing, latency. No message content, and not the search
queries. The rows drive four limits:

- per contact: more than 40 messages an hour across conversations are dropped
  at the webhook, silently;
- per conversation: more than 12 messages in 10 minutes hands the
  conversation to the team once (it is then `open`, so the bot leaves it);
- per conversation, in tokens: over 150,000 tokens in 24 hours
  (`CONVERSATION_TOKEN_LIMIT`) hands it to the team the same way. This
  catches a slow but expensive conversation that the message limit misses;
- daily budget: once `SUPPORT_BOT_DAILY_TOKEN_BUDGET` tokens are spent (UTC
  day), every new message goes to the team until midnight UTC.

`GUEST_ASSISTANT_ENABLED=false` is the guest kill switch: every guest message
is handed to the team with the public hand-off line.

Cost per day, for instance:

```sql
SELECT received_at::date AS day, audience, model_ref, model, count(*) AS messages,
       sum(prompt_tokens) AS prompt, sum(cached_prompt_tokens) AS cached,
       sum(completion_tokens) AS completion,
       round(100.0 * count(*) FILTER (WHERE outcome = 'escalated') / count(*), 1) AS escalated_pct
  FROM support_bot_turns GROUP BY 1, 2, 3, 4 ORDER BY 1 DESC;
```

`tools_used` has the tools a host turn used, in order (names only); it stays
empty for guests, whose Privacy Policy doesn't list it.

Why conversations go to a person, and whether the help search missed first:

```sql
SELECT audience, handoff_reason, count(*) AS handoffs,
       count(*) FILTER (WHERE help_search_misses > 0) AS after_a_search_miss,
       round(avg(help_searches), 1) AS avg_searches
  FROM support_bot_turns
 WHERE outcome = 'escalated' AND received_at > now() - interval '30 days'
 GROUP BY 1, 2 ORDER BY 3 DESC;
```

Many `cant_answer` hand-offs after a search miss point at the search (the
host's words aren't the docs' words); `cant_answer` without searching, or
`needs_action` for something the docs show the host how to do, point at the
prompt. The panel's own hand-offs ("Talk to a person", and "No" to "Did this
answer your question?") happen in the business app, not in a bot turn: count
those from the hand-off lines in Chatwoot.

Price `prompt - cached`, `cached` and `completion` at the model's rates.
Each conversation sends a `prompt_cache_key` (`support-<conversation id>`),
so the system prompt and earlier turns of a conversation can come from
Mistral's cache; `cached` shows how often they do. Other providers ignore the
key.

**Retention.** `POST /cron/support-retention` (daily, `Authorization: Bearer
$CRON_SECRET`) deletes the conversation cache after 24 hours and the usage
rows and the bot's webhook event ids after 90 days
(`SUPPORT_CONTEXT_RETENTION_HOURS`, `SUPPORT_BOT_RECORD_RETENTION_DAYS` in
`packages/db/src/support-bot-turns.ts`). The Privacy Policy (2026-12-10)
states both numbers, and its tests check them against those constants. The
conversations themselves live in Chatwoot, under Chatwoot's own retention
setting.

**Amount check** (`src/reply-check.ts`). Before a reply is posted, every
euro amount in it must appear in a tool result (a `*_cents` field, a Stripe
amount, or a docs passage) or earlier in the conversation. An amount the
model worked out itself, even a correct one, holds the reply back and hands
the conversation to a person, with the amount in the note. The same goes for
the answer posted with a card; a partial answer before a hand-off is dropped
instead, and the hand-off goes ahead.

Escalation is two-layered: the model can call `escalate_to_human`, and
rule-based checks (`src/escalation.ts`) force a hand-off on dispute/chargeback
language, on a payment with a dispute, or (guests only) on refund activity ≥
`REFUND_ESCALATION_THRESHOLD_EUR` — before or
regardless of model judgment.

Idempotency is two-layered too: the webhook dedupes event ids on insert, and
the task handler checks/sets `processed_events.replied_at` around the
guest-facing post, so queue retries never double-reply.

## Evals

Two, both in `src/evals/`:

- **Retrieval** (`retrieval.test.ts`, runs with `bun test` in CI): 47 host
  questions labelled with the page that answers them, plus off-topic queries
  that must find nothing. It reports Recall@3 (a right passage among the three
  the model sees) and MRR, and fails below 0.90 and 0.80. Today: 0.91 and
  0.83. A labelled page that moves fails the test too.
- **Behaviour** (`bun run eval:live`, not in CI): about 70 host questions
  against the live model (the first in `AI_MODELS`, or `--model <provider>:<model>`):
  money on a booking (answered by the real calculator over made-up bookings,
  `src/evals/bookings.ts`), other in-scope questions, self-service questions the docs answer
  (where a hand-off is the failure), payout questions (which must get the
  Stripe card, with an answer to anything else asked), off-topic requests,
  hand-offs (one with a partial answer), "am I
  talking to a person?" in EN/NL/DE/FR, injection in the message and in a
  tool result, and prompt extraction. Fake booking lookups, real docs
  search. Each answer, a partial answer included, is checked for a wrong hand-off, forbidden text, a
  repeated piece of the system prompt, a link no tool returned and an amount
  no lookup returned. Each run scores right,
  needless hand-off or wrong. Run it before and after a prompt or model change
  (five times per question, since answers vary) and read the answers it prints.
  Twenty more questions are kept apart (`--kept-apart`): run them only at the
  end of a piece of work, and don't write prompts against them.
- **Second reader** (`bun run eval:reader`, not in CI): over 60 wrong replies that code
  lets through, half of them from a room about something else, which it must stop, and
  some 30 good ones it must let go. Run it before a model goes into `AI_HOST_CHECK_MODELS`.

Both sets were written by hand from the docs. Add real host questions,
anonymised, as they come in.

## Layout

- `src/index.ts` — Hono routes (webhook + task handler)
- `src/process.ts` — the async pipeline per guest message
- `src/agent/` — system prompt (`prompt.ts`), tool registry with Zod-validated
  dispatch (`tools.ts`), the model loop and the per-turn failover (`loop.ts`)
- `src/escalation.ts` — rule-driven escalation checks
- `src/knowledge/` — docs and legal texts: MDX parsing, sources per audience, search
- `src/evals/` — retrieval and behaviour evals; `scripts/eval-behaviour.ts` runs the live one
- `src/limits.ts` — rate limits and the daily token budget
- `src/handoff-message.ts` — the public hand-off line
- `src/reply-check.ts` — the amount check before a reply is posted
- `src/chatwoot/` — re-exports of the shared Chatwoot client and signature
  check in `@openbookings/support` (also used by apps/business)
- `src/host/` — host-ticket agent: prompt, tools, booking queries
- `src/support/` — business-support webhook and reply-email task
- `src/tasks.ts` — task queue (QStash) + delivery verification

- `src/testing/mocks.ts` — shared `@openbookings/db` / Chatwoot test doubles
  (registered once, because `mock.module` is process-global)

Reservation/cache/idempotency queries live in `@openbookings/db`
(`packages/db/src/support.ts`); the payment summary lives in
`@openbookings/stripe` (`getPaymentSummary`).

The two tables are created by `packages/db/drizzle/0006_support_bot.sql`.
Apply it **by hand** (psql or the Neon SQL editor) — this repo has no drizzle
journal, so `bun run db:migrate` does not track it. Every statement is
idempotent, so re-running the file is safe.

## Environment

```
AI_MODELS                           # e.g. mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct
                                    # (unset: mistral:$MISTRAL_MODEL, as before AI_MODELS existed)
MISTRAL_API_KEY                     # with a mistral: model
SCALEWAY_AI_API_KEY                 # with a scaleway: model (SCALEWAY_AI_BASE_URL optional)
OPENAI_COMPATIBLE_BASE_URL          # with an openai-compatible: model (OPENAI_COMPATIBLE_API_KEY optional)
CHATWOOT_BASE_URL
CHATWOOT_ACCOUNT_ID
CHATWOOT_BOT_ACCESS_TOKEN           # Settings → Bots → your bot → Access token
CHATWOOT_BOT_WEBHOOK_SECRET         # Settings → Bots → your bot → Webhook secret
SERVICE_BASE_URL                    # public URL of this service (QStash task target)
REFUND_ESCALATION_THRESHOLD_EUR     # optional, default 250; guest conversations only
GUEST_ASSISTANT_ENABLED             # optional, on unless false: off hands every guest message to the team
SUPPORT_BOT_DAILY_TOKEN_BUDGET      # optional, default 5000000 tokens per UTC day (guest + host)
CRON_SECRET                         # authorizes POST /cron/support-retention (daily)
CHATWOOT_VERIFIED_INBOX_IDS         # optional, e.g. "3,7": guest inboxes with "Enforce user identity validation" (HMAC) ON.
                                    # There the signed contact identifier MUST be the guest's OpenBookings user id: the
                                    # bot lists bookings by that account's own (verified) email, never the contact's email.
                                    # Empty (default): the bot needs an explicit booking reference everywhere.
TASKS_AUTH_DISABLED=true            # local dev only: skip task auth on /tasks/*. Ignored (and boot fails) unless SERVICE_BASE_URL is localhost

QSTASH_TOKEN
QSTASH_CURRENT_SIGNING_KEY
QSTASH_NEXT_SIGNING_KEY
QSTASH_URL                          # optional, for a non-default region

# monitoring (optional; off when SENTRY_DSN is unset):
SENTRY_DSN                          # errors, a trace per request and per turn, a log line per turn (src/instrument.ts)
SENTRY_ENVIRONMENT                  # optional; default production when NODE_ENV=production, else development
SENTRY_TRACES_SAMPLE_RATE           # optional, 0–1; default 1 (every request: the bot handles few)

# host support (only while SUPPORT_CHAT_ENABLED=true):
SUPPORT_CHAT_ENABLED
SUPPORT_ASSISTANT_ENABLED           # the assistant answers host tickets
CHATWOOT_BUSINESS_INBOX_ID          # numeric id of the Business support inbox (/inboxes/<id>)
CHATWOOT_BUSINESS_INBOX_IDENTIFIER  # that inbox's long identifier, as in apps/business; reads a ticket's messages
CHATWOOT_ACCOUNT_WEBHOOK_SECRET     # Settings → Integrations → Webhooks → business-support entry
BUSINESS_APP_URL                    # links in reply emails
LETTERMINT_PROJECT_TOKEN            # read by @openbookings/mailing
```

`CHATWOOT_BOT_ACCESS_TOKEN` must be the **Agent Bot's** access token, never a
person's (Profile → Access token), so its replies reach Chatwoot (and the
business panel) as `agent_bot`. `CHATWOOT_BOT_WEBHOOK_SECRET` is the secret
Chatwoot signs the Agent Bot's webhook (`/webhooks/chatwoot`) with. The full
name → Chatwoot screen map is in `packages/support/README.md`.

`DATABASE_URL` and `STRIPE_SECRET_KEY` are read inside `@openbookings/db` and
`@openbookings/stripe` — no separate copies here, but they are still required.

Everything the current configuration needs (the chosen queue's credentials,
and the host-support set while it is on) is asserted at startup
(`assertRequiredEnv` in `src/env.ts`, called only when `src/index.ts` is the
entrypoint). A revision with incomplete config fails to go live rather than
starting healthy and 500-ing every webhook — which Chatwoot would retry.

## Monitoring

With `SENTRY_DSN` set, the bot reports to Sentry (`src/instrument.ts`,
`src/observability.ts`). Release = the image's commit (`GIT_SHA`), the same
value the root endpoint shows.

- **Errors:** anything a request or task throws (the queue then retries it),
  and the failures the bot swallows on purpose (recording a turn's usage, the
  hand-off notice, a broken lookup, a reply email), reported where they happen
  with `reportError`. A missed migration shows up here.
- **Traces:** one per request, and a `support turn` span per task. Each turn
  has `support.conversation_id`, `support.event_id`, `support.outcome`,
  `support.model`, `support.latency_ms`, the QStash retry count
  (`messaging.message.retry.count`) and the time it waited since the
  webhook (`messaging.message.receive.latency`, in ms).
- **Logs:** one `support turn finished` line per turn, with the same
  attributes plus the audience, retry count and queue delay.

To follow a conversation, search for `support.conversation_id:<id>` (spans and
logs) or the `conversation_id` tag (errors).

No message text, prompts, request bodies, headers, query data or local
variables are sent: `dataCollection` is off for all of them. An error goes as
a copy with only its class name, a cleaned message and its stack frames
(`src/redact.ts`): never its other properties, such as the agent loop's tool
log, and never a response body inside its message. Console output is not sent
at all, because `console.error` arguments can hold that tool log.

## Develop

```sh
bun install
bun run dev   # http://localhost:3000
bun test
bun run build # tsc --noEmit; there is no bundle, Bun runs the TS directly
```

## Testing locally

Two local-dev flags in `.env.local` make the pipeline runnable without QStash:
`TASKS_INLINE=true` dispatches straight to the task handler instead of
enqueueing, and `TASKS_AUTH_DISABLED=true` lets that self-call through. Both
are refused at startup when `NODE_ENV=production`.

```sh
bun run scripts/check-models.ts     # per model: key, tool schemas, a lookup, a hand-off
bun run dev                         # :3003

# signed webhook, no Chatwoot or tunnel needed
bun run scripts/send-webhook.ts --conversation 1 "what time is check-in?"
bun run scripts/send-webhook.ts --replay --conversation 1 "..."   # idempotency
```

`send-webhook.ts` signs with `CHATWOOT_BOT_WEBHOOK_SECRET` exactly as Chatwoot
does, so it exercises the real verification path. `--replay` reuses the
previous message id: the second delivery must return `duplicate: true` and
must not produce a second reply.

Escalation is easiest to check with dispute vocabulary — e.g. `"ik ga een
terugboeking starten via mijn bank"` should post a private note, flip the
conversation to `open`, and never reach the model.

To receive real Chatwoot deliveries the webhook URL must be a public domain
(Chatwoot rejects `localhost` and `host.docker.internal`), so run
`cloudflared tunnel --url http://localhost:3003` and register
`https://<subdomain>/webhooks/chatwoot`.

## Deploy

The image is built and pushed by the `build-support` job in
`.github/workflows/docker-image.yml`, from `apps/support-bot/Dockerfile` (same
turbo-prune shape as web/business). Runtime config — both the non-secret env
vars and the secrets — is set on the deployment target, not at build time, so
secrets never appear in build logs.

`SERVICE_BASE_URL` is the QStash target, and QStash signs each delivery for
that exact URL, so it must equal the service's own public URL. That URL does not exist until the
first deploy — deploy once, then set the variable and redeploy.

```sh
docker build -f apps/support-bot/Dockerfile -t support-bot .   # from repo root
```
