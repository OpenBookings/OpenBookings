-- 0066_support_bot_turn_model_ref — which configured model served a support
-- bot turn, as `<provider>:<model id>` from AI_MODELS (packages/ai), e.g.
-- 'mistral:mistral-small-2603'.
--
-- `model` (0064) stays: it is the name the provider gave in its answer, which
-- for an alias such as mistral-small-latest says which version answered. With
-- more than one provider configured, the model name alone no longer says who
-- served the turn; model_ref does.
--
-- The bot also reads it back: a conversation stays on the model its last turn
-- used, and moves on only when that model fails (apps/support-bot).
-- Still no message text. Same retention as the rest of the row (90 days).
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE support_bot_turns
  ADD COLUMN IF NOT EXISTS model_ref text;
