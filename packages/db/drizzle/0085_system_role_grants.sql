-- 0085_system_role_grants — two rights ob_system (0049) was missing.
--
-- The apps run as ob_system until web and business move to their own roles.
-- Backup codes (0076) gave it SELECT and DELETE only, so a host could not save
-- or use one; and only ob_app could close the reports on a deleted review
-- (0068). Both were granted by hand on production on 2026-12-31.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT INSERT, UPDATE ON host_backup_codes TO ob_system;
    GRANT EXECUTE ON FUNCTION app.close_deleted_review_reports(uuid, uuid, timestamptz, text) TO ob_system;
  END IF;
END
$$;
