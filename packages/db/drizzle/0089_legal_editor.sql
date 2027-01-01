-- 0089_legal_editor — the admin console writes and announces the legal texts.
--
--   * ob_admin_write gets drafts, releases, events and notices; the triggers of
--     0088 keep what is published as it is. ob_admin_read reads them.
--   * ob_system, which the jobs and the webhook use, sends the notices.
--   * An urgent release carries the explanation its recipients get.
--   * A notice says which documents it is about, and when it was first tried.
--     Its address can be cleared: it is an email log, kept as long as the
--     privacy texts say (packages/legal/src/admin/notices.ts).
--   * A draft counts its saves.
--   * Two locks are tighter: only the import publishes without a type of
--     change, and a postponement takes the same lock as an announcement.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE legal_releases ADD COLUMN IF NOT EXISTS explanation text NULL;
ALTER TABLE legal_releases DROP CONSTRAINT IF EXISTS legal_releases_explanation;
ALTER TABLE legal_releases ADD CONSTRAINT legal_releases_explanation
  CHECK ((change_type IS NOT DISTINCT FROM 'urgent') = (explanation IS NOT NULL));

-- Goes up with every save of a draft, so nobody overwrites or announces a text they haven't seen.
ALTER TABLE legal_versions ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;

-- Nothing has queued a notice before this, so there is no row without documents.
ALTER TABLE legal_notices ADD COLUMN IF NOT EXISTS documents text[] NOT NULL;
ALTER TABLE legal_notices ADD COLUMN IF NOT EXISTS attempted_at timestamptz NULL;
ALTER TABLE legal_notices ALTER COLUMN email DROP NOT NULL;
-- Every hotel someone was told for: what is left as proof when the address is gone.
ALTER TABLE legal_notices ADD COLUMN IF NOT EXISTS organization_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE legal_notices DROP COLUMN IF EXISTS organization_id;
-- Skipped: overtaken by a newer event of the same release, or the account is gone.
ALTER TABLE legal_notices DROP CONSTRAINT IF EXISTS legal_notices_status_check;
ALTER TABLE legal_notices ADD CONSTRAINT legal_notices_status_check
  CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'skipped'));
CREATE INDEX IF NOT EXISTS legal_notices_message_idx ON legal_notices (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS legal_notices_queued_idx ON legal_notices (id) WHERE status = 'queued';

CREATE OR REPLACE FUNCTION legal_releases_locked() RETURNS trigger AS $$
DECLARE
  d text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a legal release cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.change_type IS NULL) = (NEW.effective_at > clock_timestamp()) THEN
      RAISE EXCEPTION 'a legal release starts in the future; only an imported one, without a change type, lies in the past'
        USING ERRCODE = 'P0001';
    END IF;
    -- Only the import publishes without one.
    IF NEW.change_type IS NULL AND current_user = 'ob_admin_write' THEN
      RAISE EXCEPTION 'a legal release needs a type of change' USING ERRCODE = 'P0001';
    END IF;
    -- The proof of the notice period.
    IF NEW.change_type IS NOT NULL AND NEW.announced_at <> now() THEN
      RAISE EXCEPTION 'a legal release is announced when it is created' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  -- The lock an announcement takes. Otherwise a postponement still open at
  -- midnight would let another version be announced next to this one. Then look
  -- at the clock: waiting takes time.
  FOR d IN SELECT document FROM legal_versions WHERE release_id = OLD.id ORDER BY document LOOP
    PERFORM pg_advisory_xact_lock(hashtext('legal:' || d));
  END LOOP;
  IF OLD.status <> 'announced' OR OLD.effective_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'a legal release cannot change once it is in force or withdrawn' USING ERRCODE = 'P0001';
  END IF;
  -- Postponed: only the date, and later.
  IF NEW.effective_at > OLD.effective_at
     AND (to_jsonb(NEW) - 'effective_at') = (to_jsonb(OLD) - 'effective_at') THEN
    RETURN NEW;
  END IF;
  -- Withdrawn: only the status.
  IF NEW.status = 'withdrawn' AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'an announced legal release can only be moved to a later date, or withdrawn' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- What a notice has to say: the versions in the release it is about.
CREATE OR REPLACE VIEW legal_event_versions AS
  SELECT e.id AS event_id, e.event, v.document, v.version, v.summary,
         r.change_type, r.explanation, COALESCE(e.new_effective_at, r.effective_at) AS effective_at
    FROM legal_events e
    JOIN legal_releases r ON r.id = e.release_id
    JOIN legal_versions v ON v.release_id = r.id;

-- ---------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_admin_read') THEN
    GRANT SELECT ON legal_releases, legal_versions, legal_texts, legal_events, legal_notices,
      legal_published_versions, legal_published_texts TO ob_admin_read;
    GRANT SELECT (account_type) ON "user" TO ob_admin_read;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_admin_write') THEN
    GRANT SELECT ON legal_releases, legal_versions, legal_texts, legal_events, legal_notices,
      legal_published_versions, legal_published_texts TO ob_admin_write;
    GRANT INSERT, UPDATE, DELETE ON legal_versions, legal_texts TO ob_admin_write;
    GRANT INSERT ON legal_releases, legal_events, legal_notices TO ob_admin_write;
    GRANT UPDATE (effective_at, status) ON legal_releases TO ob_admin_write;
    GRANT SELECT (account_type) ON "user" TO ob_admin_write;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT ON legal_event_versions, legal_events, legal_notices TO ob_system;
    GRANT SELECT (id, deleted_at) ON "user" TO ob_system;
    REVOKE UPDATE ON legal_notices FROM ob_system;
    GRANT UPDATE (status, message_id, attempted_at, sent_at, delivered_at, failed_at, email, user_id) ON legal_notices TO ob_system;
  END IF;
END
$$;
