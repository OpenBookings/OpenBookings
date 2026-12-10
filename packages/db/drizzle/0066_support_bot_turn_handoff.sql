-- 0066_support_bot_turn_handoff — why a turn went to a person, how the help
-- search did, and a new outcome, on support_bot_turns (0063):
--
--   handoff_reason      the fixed hand-off code (packages/support,
--                       handoff-reason.ts: needs_action, cant_answer,
--                       check_amount, …) when the turn ended in a hand-off;
--                       null otherwise.
--   help_searches       search_help calls in the turn.
--   help_search_misses  of those, how many found nothing.
--   outcome             gains 'redirected': the assistant answered with a
--                       fixed card (packages/support, assistant-card.ts),
--                       e.g. "payouts are handled in Stripe", and the host
--                       chooses to speak to a person or close the ticket.
--
-- Together they show which rule hands the most conversations to the team,
-- and whether the assistant gives up because the docs lack an answer or
-- because its search missed one (apps/support-bot README, "Usage").
--
-- Still no message text: a code from a fixed list and two counts. The search
-- queries themselves are not kept.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE support_bot_turns
  ADD COLUMN IF NOT EXISTS handoff_reason     text,
  ADD COLUMN IF NOT EXISTS help_searches      integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS help_search_misses integer NOT NULL DEFAULT 0;

-- The outcome CHECK was inline in 0063, so Postgres named it
-- support_bot_turns_outcome_check. Drop and re-add it with 'redirected';
-- NOT VALID then VALIDATE: the usual pattern, though the drop already takes
-- the table lock and the table is small (one row per bot turn).
ALTER TABLE support_bot_turns DROP CONSTRAINT IF EXISTS support_bot_turns_outcome_check;
ALTER TABLE support_bot_turns ADD CONSTRAINT support_bot_turns_outcome_check CHECK (outcome IN (
  'reply', 'redirected', 'escalated', 'rate_limited', 'over_budget', 'disabled', 'taken_over'
)) NOT VALID;
ALTER TABLE support_bot_turns VALIDATE CONSTRAINT support_bot_turns_outcome_check;
