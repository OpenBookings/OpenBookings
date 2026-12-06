-- 0063_support_bot_turns — one row per guest or host message the support bot
-- takes on: what it cost and how it ended. No message content.
--
-- Two jobs:
--  1. Rate limits. The bot counts recent rows per conversation and per
--     Chatwoot contact before it spends a model call (apps/support-bot,
--     src/limits.ts), and sums today's tokens against a daily budget.
--  2. Usage. Tokens, model calls, tool calls, outcome and latency per turn, so
--     cost, escalation rate and resolution rate can be read with SQL.
--
-- Deliberately no message text, no email, no name: contact_id is Chatwoot's
-- numeric contact id, which only means something inside our own Chatwoot.
-- Rows are deleted after 90 days (pruneSupportBotData and
-- SUPPORT_BOT_RECORD_RETENTION_DAYS, packages/db src/support-bot-turns.ts).
--
-- Not processed_events: that table is shared with the Stripe ledger, and its
-- rows are only an idempotency key.
--
-- Written by the support bot (ob_system); nothing in the apps reads it.
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS support_bot_turns (
  -- Same key as processed_events: `message_created:<chatwoot message id>`.
  event_id          text        PRIMARY KEY,
  conversation_id   bigint      NOT NULL,
  -- Chatwoot contact id; null when the webhook carried none.
  contact_id        bigint,
  audience          text        NOT NULL CHECK (audience IN ('guest', 'host')),
  received_at       timestamptz NOT NULL DEFAULT now(),
  -- Null while the turn is queued or running.
  finished_at       timestamptz,
  outcome           text        CHECK (outcome IN (
                                  'reply',         -- the bot answered
                                  'escalated',     -- handed to a person (model, rules or failure)
                                  'rate_limited',  -- over a per-conversation or per-contact limit
                                  'over_budget',   -- today's token budget was spent
                                  'disabled',      -- the assistant is switched off
                                  'taken_over'     -- a person had the conversation; the bot stayed quiet
                                )),
  model_calls       integer     NOT NULL DEFAULT 0,
  prompt_tokens     integer     NOT NULL DEFAULT 0,
  completion_tokens integer     NOT NULL DEFAULT 0,
  tool_calls        integer     NOT NULL DEFAULT 0,
  latency_ms        integer
);

CREATE INDEX IF NOT EXISTS support_bot_turns_conversation_idx
  ON support_bot_turns (conversation_id, received_at);
CREATE INDEX IF NOT EXISTS support_bot_turns_contact_idx
  ON support_bot_turns (contact_id, received_at) WHERE contact_id IS NOT NULL;
-- The daily budget sums today's rows; pruning deletes old ones.
CREATE INDEX IF NOT EXISTS support_bot_turns_received_idx
  ON support_bot_turns (received_at);

-- App roles (0049): the support bot runs as ob_system. ob_app gets nothing.
ALTER TABLE support_bot_turns ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_bot_turns TO ob_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    REVOKE ALL ON support_bot_turns FROM ob_app;
  END IF;
END
$$;
