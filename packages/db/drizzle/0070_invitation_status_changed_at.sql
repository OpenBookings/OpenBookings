-- 0070_invitation_status_changed_at — when a team invitation was accepted,
-- declined or withdrawn.
--
-- The Privacy notice for hosts keeps team invitations for 30 days after they
-- are accepted or expire (INVITATION_RETENTION_DAYS, packages/db/src/host-retention.ts).
-- Better Auth's invitation row knows when it expires but not when its status
-- changed, so a trigger stamps `status_changed_at` on every status change,
-- whoever makes it (Better Auth's accept/reject/cancel, or a re-invite that
-- cancels the old one).
--
-- Backfill: an accepted invitation takes the time its member row was created
-- (the acceptance); any other non-pending row, or an accepted one whose
-- member has since been removed, takes now(), so it is kept 30 days from this
-- migration rather than deleted early.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the trigger, the function and the column.

SET lock_timeout = '5s';

ALTER TABLE "invitation" ADD COLUMN IF NOT EXISTS status_changed_at timestamptz NULL;

CREATE OR REPLACE FUNCTION app.invitation_status_changed() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS invitation_status_changed ON "invitation";
CREATE TRIGGER invitation_status_changed
  BEFORE UPDATE OF status ON "invitation"
  FOR EACH ROW EXECUTE FUNCTION app.invitation_status_changed();

UPDATE "invitation" i
   SET status_changed_at = COALESCE(
         (SELECT min(m."createdAt")
            FROM "member" m
            JOIN "user" u ON u.id = m."userId"
           WHERE i.status = 'accepted'
             AND m."organizationId" = i."organizationId"
             AND lower(u.email) = lower(i.email)
             AND m."createdAt" >= i."createdAt"),
         now())
 WHERE i.status <> 'pending'
   AND i.status_changed_at IS NULL;

REVOKE ALL ON FUNCTION app.invitation_status_changed() FROM PUBLIC;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['ob_app', 'ob_auth', 'ob_system'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION app.invitation_status_changed() TO %I', r);
    END IF;
  END LOOP;
END
$$;
