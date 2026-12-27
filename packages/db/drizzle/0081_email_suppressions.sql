-- 0081_email_suppressions — addresses our email provider won't deliver to.
--
--   email_suppressions  one row per block at Lettermint (a hard bounce, a spam
--                       complaint, one added by hand), so sign-in and the team
--                       page can say so instead of "check your inbox".
--
-- value_hash is the SHA-256 of what is blocked (an address, a domain or an
-- extension), never the value itself; see packages/db/src/email-suppressions.ts.
-- Rows come from Lettermint's webhook (apps/web, /api/lettermint/webhook) and
-- go when Lettermint lifts the block or a guest deletes their account.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the table.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS email_suppressions (
  -- Lettermint's id: what suppression.removed names.
  suppression_id  text        PRIMARY KEY,
  value_hash      text        NOT NULL,
  reason          text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_suppressions_value_hash_check CHECK (value_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS email_suppressions_value_hash_idx ON email_suppressions (value_hash);

-- App roles (0049): the webhook (ob_system) writes, account deletion (ob_auth)
-- deletes, the apps (ob_app) only look an address up. No row-level security:
-- a row names nobody.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON email_suppressions TO ob_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_auth') THEN
    GRANT SELECT, DELETE ON email_suppressions TO ob_auth;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    GRANT SELECT ON email_suppressions TO ob_app;
  END IF;
END
$$;
