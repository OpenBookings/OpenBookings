-- 0084_support_bot_turn_checks — how a host turn's answer came about, on
-- support_bot_turns (0063): the kinds of question in the message, how many
-- replies the assistant wrote, and which checks sent one back.
--
-- Codes from fixed lists only (apps/support-bot/src/host/room: QUESTION_KINDS,
-- REPLY_CHECKS); no question, reply or reason text. Same retention as the rest
-- of the row (90 days). The privacy notice for hosts lists them (2026-12-31).
-- Host turns only: a guest turn leaves them empty.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE support_bot_turns
  ADD COLUMN IF NOT EXISTS question_kinds  text[]  NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS reply_tries     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rejected_checks text[]  NOT NULL DEFAULT '{}';
