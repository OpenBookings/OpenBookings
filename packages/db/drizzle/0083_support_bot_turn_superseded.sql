-- 0083_support_bot_turn_superseded — a new outcome on support_bot_turns (0063):
-- 'superseded'. A host who sends two messages in a row gets one answer: the turn
-- of the older message stops, and the newest one's answers both.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE support_bot_turns DROP CONSTRAINT IF EXISTS support_bot_turns_outcome_check;
ALTER TABLE support_bot_turns ADD CONSTRAINT support_bot_turns_outcome_check CHECK (outcome IN (
  'reply', 'redirected', 'escalated', 'rate_limited', 'over_budget', 'disabled', 'taken_over', 'superseded'
)) NOT VALID;
ALTER TABLE support_bot_turns VALIDATE CONSTRAINT support_bot_turns_outcome_check;
