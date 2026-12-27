-- 0082_support_bot_turn_tools — which tools the host assistant used in a turn,
-- in order (get_booking, search_help, …), on support_bot_turns (0063).
--
-- tool_calls says how many lookups a turn made, not which: a wrong answer
-- couldn't be told apart from a lookup that was never made. Names from a fixed
-- list only; no arguments, results or message text. Same retention as the rest
-- of the row (90 days).
--
-- Host turns only. A guest turn leaves it empty: the guest Privacy Policy lists
-- what is recorded per message, and this isn't in it.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE support_bot_turns
  ADD COLUMN IF NOT EXISTS tools_used text[] NOT NULL DEFAULT '{}';
