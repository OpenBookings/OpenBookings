-- 0062_user_last_property — the hotel a business-console user last worked in.
--
-- The current hotel lives on the `session` row (0055), and a new sign-in is a
-- new session row with nothing stored, so every sign-in landed on the first
-- hotel in switcher order. "user"."lastPropertyId" remembers the hotel the
-- user was last on, across sign-outs and devices; packages/authz reads it
-- (raw SQL) only when the session itself stores nothing usable, and only if
-- the user can still reach that hotel. A stale value is ignored, never an
-- error and never a grant of access.
--
-- Written next to the session pointers by setCurrentProperty (an explicit
-- switch, or the console writing back a resolved pick), bound to the verified
-- user id. A demo hotel the console only fell back to is not written.
--
-- Deliberately NOT a Better Auth additionalField, like activePropertyId:
-- nothing in Better Auth reads or writes it, so /update-user cannot touch it.
--
-- ON DELETE SET NULL: a deleted property just means "nothing remembered". The
-- column goes with the user row when the account is deleted.
--
-- ob_app (0049) gets column-level SELECT and UPDATE, and an UPDATE policy on
-- its own row only ("user" had a SELECT policy and no UPDATE grant before).
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS "lastPropertyId" uuid
  REFERENCES properties(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    GRANT SELECT ("lastPropertyId"), UPDATE ("lastPropertyId") ON "user" TO ob_app;
    DROP POLICY IF EXISTS ob_app_own_update ON "user";
    CREATE POLICY ob_app_own_update ON "user" FOR UPDATE TO ob_app
      USING (id = app.user_id()) WITH CHECK (id = app.user_id());
  END IF;
END
$$;
