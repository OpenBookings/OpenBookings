-- 0076_host_passkeys — backup codes for hosts, the "Not now" on passkey setup,
-- and Google sign-in removed for hosts.
--
-- Hosts now sign in with a login link and a passkey; Google sign-in is gone
-- for them. A host who loses every passkey signs in again with a backup code.
--
-- host_backup_codes: 10 per set, single-use, shown once. Only a plain SHA-256
-- hash of the 16-character code is stored (no secret key, so rotating
-- BETTER_AUTH_SECRET never invalidates them). used_at is set when a code is
-- spent; a new set replaces the old one. UNIQUE (user_id, code_hash) keeps a
-- code from being stored twice. Rows go with the user (ON DELETE CASCADE).
--
-- "user".passkey_setup_skipped_at: when the host pressed "Not now" on the
-- optional passkey step. Deliberately NOT a Better Auth additionalField:
-- nothing in Better Auth reads or writes it, so /update-user cannot touch it.
--
-- "user".backup_codes_saved_at: when the host ticked "I've saved these codes"
-- for their current set. Codes are issued as they are shown, so issuing alone
-- doesn't mean they were kept; until this is set, the Security page offers
-- new ones. A new set clears it. Not a Better Auth field either.
--
-- Google accounts of hosts: deletes the `account` rows with "providerId" =
-- 'google' whose user has account_type = 'business', and clears "user".image
-- for those users when it points at googleusercontent.com (the Google profile
-- picture; the host privacy notice stops listing it). Guests keep theirs.
-- Email and names stay; no booking, property or other user data is touched.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- NOT reversible for the Google part: only the OAuth link and the Google
-- picture go. An affected host signs in with a login link (their email is
-- kept) and can add a passkey from there. The table and columns can be dropped.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS host_backup_codes (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    text        NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  code_hash  text        NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);

ALTER TABLE "user" ADD COLUMN IF NOT EXISTS passkey_setup_skipped_at timestamptz;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS backup_codes_saved_at timestamptz;

DELETE FROM account
 WHERE "providerId" = 'google'
   AND "userId" IN (SELECT id FROM "user" WHERE account_type = 'business');

UPDATE "user"
   SET image = NULL
 WHERE account_type = 'business'
   AND image LIKE '%googleusercontent.com%';

-- App roles (0049): the business app (ob_app) and the cleanup cron (ob_system).
-- No row-level security, as for support_ticket_drafts: every query is keyed on
-- the signed-in user's id. "user" already lets ob_app update its own row (0062).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT, DELETE ON host_backup_codes TO ob_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON host_backup_codes TO ob_app;
    GRANT SELECT (passkey_setup_skipped_at), UPDATE (passkey_setup_skipped_at) ON "user" TO ob_app;
    GRANT SELECT (backup_codes_saved_at), UPDATE (backup_codes_saved_at) ON "user" TO ob_app;
  END IF;
END
$$;
