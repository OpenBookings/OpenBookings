-- 0066_support_bot_turn_handoff — why a turn went to a person, and how the
-- help search did, on support_bot_turns (0063):
--
--   handoff_reason      the fixed hand-off code (packages/support,
--                       handoff-reason.ts: needs_action, cant_answer,
--                       check_amount, …) when the turn ended in a hand-off;
--                       null otherwise.
--   help_searches       search_help calls in the turn.
--   help_search_misses  of those, how many found nothing.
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
