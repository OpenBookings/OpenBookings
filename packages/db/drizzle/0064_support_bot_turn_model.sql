-- 0064_support_bot_turn_model — two more columns on support_bot_turns (0063):
-- which model served the turn, and how much of its prompt Mistral served
-- from its prompt cache. Together with the token counts that is enough to
-- work out a turn's cost from Mistral's price list, and to see whether
-- prompt caching works (apps/support-bot, promptCacheKey in src/agent/loop.ts).
--
-- cached_prompt_tokens is part of prompt_tokens, not on top of it.
-- Still no message text.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE support_bot_turns
  ADD COLUMN IF NOT EXISTS cached_prompt_tokens integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS model                text;
