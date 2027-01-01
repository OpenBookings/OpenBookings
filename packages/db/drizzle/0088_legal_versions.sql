-- 0088_legal_versions — the legal texts, their versions and their release.
--
--   legal_releases  one date on which one or more versions take effect
--   legal_versions  a version of a document; without a release it is a draft
--   legal_texts     its text, per language
--   legal_events    what was done to a release, append-only
--   legal_notices   the emails about it, one per address
--
-- "In force", "upcoming" and "replaced" follow from effective_at and are never
-- stored, so nothing has to run at midnight.
--
-- The locks are triggers, not grants or row-level security: ob_system bypasses
-- RLS, and a published text must stay as it was for every role. The apps read
-- the two legal_published_* views, which leave drafts out, and have no rights
-- on the tables.
--
-- org_consent, the proof that a host accepted, becomes append-only too, and
-- keeps its organisation from being deleted.
--
-- Nothing reads these tables until LEGAL_SOURCE says so. Idempotent: safe to
-- replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS legal_releases (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  status         text        NOT NULL CHECK (status IN ('announced', 'withdrawn')),
  -- NULL: published before this was recorded (the import).
  change_type    text        NULL CHECK (change_type IN ('material', 'editorial', 'urgent')),
  urgent_ground  text        NULL CHECK (urgent_ground IN ('legal_duty', 'sudden_danger')),
  effective_at   timestamptz NOT NULL,
  announced_at   timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT legal_releases_urgent_ground CHECK ((change_type IS NOT DISTINCT FROM 'urgent') = (urgent_ground IS NOT NULL)),
  CONSTRAINT legal_releases_midnight CHECK ((effective_at AT TIME ZONE 'Europe/Amsterdam')::time = '00:00'),
  CONSTRAINT legal_releases_announced_first CHECK (announced_at < effective_at)
);

CREATE TABLE IF NOT EXISTS legal_versions (
  id            uuid  PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id    uuid  NULL REFERENCES legal_releases(id) ON DELETE RESTRICT,
  document      text  NOT NULL CHECK (document IN ('host-agreement', 'host-privacy', 'terms', 'privacy')),
  version       text  NOT NULL CHECK (version ~ '^[0-9A-Za-z]+([.-][0-9A-Za-z]+)*$'),
  summary       text  NULL,
  facts         jsonb NOT NULL DEFAULT '{}',
  content_hash  text  NULL CHECK (content_hash ~ '^v[0-9]+:[0-9a-f]{64}$'),
  UNIQUE (document, version),
  UNIQUE (release_id, document),
  CONSTRAINT legal_versions_released_hash CHECK (release_id IS NULL OR content_hash IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS legal_texts (
  version_id          uuid    NOT NULL REFERENCES legal_versions(id) ON DELETE CASCADE,
  locale              text    NOT NULL CHECK (locale IN ('en', 'nl', 'fr')),
  title               text    NOT NULL,
  markdown            text    NOT NULL,
  in_short            text[]  NOT NULL DEFAULT '{}',
  is_authoritative    boolean NOT NULL,
  translation_status  text    NOT NULL CHECK (translation_status IN ('translated', 'draft')),
  PRIMARY KEY (version_id, locale)
);
CREATE UNIQUE INDEX IF NOT EXISTS legal_texts_one_authoritative ON legal_texts (version_id) WHERE is_authoritative;

CREATE TABLE IF NOT EXISTS legal_events (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id        uuid        NOT NULL REFERENCES legal_releases(id) ON DELETE RESTRICT,
  event             text        NOT NULL CHECK (event IN ('announced', 'postponed', 'withdrawn')),
  actor             text        NOT NULL,
  reason            text        NOT NULL,
  old_effective_at  timestamptz NULL,
  new_effective_at  timestamptz NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS legal_events_release_idx ON legal_events (release_id);

CREATE TABLE IF NOT EXISTS legal_notices (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         uuid        NOT NULL REFERENCES legal_events(id) ON DELETE RESTRICT,
  email            text        NOT NULL,
  organization_id  text        NULL,
  user_id          text        NULL,
  status           text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'failed')),
  message_id       text        NULL,
  sent_at          timestamptz NULL,
  delivered_at     timestamptz NULL,
  failed_at        timestamptz NULL,
  UNIQUE (event_id, email)
);

ALTER TABLE org_consent ADD COLUMN IF NOT EXISTS content_hash text NULL;
ALTER TABLE org_consent ADD COLUMN IF NOT EXISTS acceptance_kind text NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_consent_acceptance_kind_check') THEN
    ALTER TABLE org_consent
      ADD CONSTRAINT org_consent_acceptance_kind_check CHECK (acceptance_kind IN ('signup', 'upcoming'));
  END IF;
  -- Deleting an organisation used to delete the proof of what it accepted.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_consent_organization_id_fkey' AND confdeltype <> 'r') THEN
    ALTER TABLE org_consent
      DROP CONSTRAINT org_consent_organization_id_fkey,
      ADD CONSTRAINT org_consent_organization_id_fkey
        FOREIGN KEY (organization_id) REFERENCES "organization"(id) ON DELETE RESTRICT;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Locks
-- ---------------------------------------------------------------------------

-- The functions that read a table fix their search_path: a temporary table with
-- the same name would otherwise be read instead, and switch the lock off.

-- For rows that never change, and for TRUNCATE, which row triggers don't see.
CREATE OR REPLACE FUNCTION append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION legal_releases_locked() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a legal release cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.change_type IS NULL) = (NEW.effective_at > clock_timestamp()) THEN
      RAISE EXCEPTION 'a legal release starts in the future; only an imported one, without a change type, lies in the past'
        USING ERRCODE = 'P0001';
    END IF;
    -- The proof of the notice period.
    IF NEW.change_type IS NOT NULL AND NEW.announced_at <> now() THEN
      RAISE EXCEPTION 'a legal release is announced when it is created' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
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

CREATE OR REPLACE FUNCTION legal_versions_locked() RETURNS trigger AS $$
DECLARE
  r legal_releases%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.release_id IS NOT NULL THEN
      RAISE EXCEPTION 'a legal version starts as a draft' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.release_id IS NOT NULL THEN
    RAISE EXCEPTION 'legal version % % is published and cannot change', OLD.document, OLD.version USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.release_id IS NULL THEN RETURN NEW; END IF;

  SELECT * INTO r FROM legal_releases WHERE id = NEW.release_id;
  -- now() is the start of the transaction. Otherwise a draft could be added to
  -- a release that is already in force.
  IF r.created_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'a legal version joins a release only when that release is created' USING ERRCODE = 'P0001';
  END IF;
  -- The unique index allows at most one; a published version needs exactly one.
  IF NOT EXISTS (SELECT 1 FROM legal_texts WHERE version_id = NEW.id AND is_authoritative) THEN
    RAISE EXCEPTION 'a legal version needs its authoritative text before it is released' USING ERRCODE = 'P0001';
  END IF;
  -- "Upcoming" depends on the clock, so no unique index can hold this. The lock
  -- makes two announcements of one document take turns.
  PERFORM pg_advisory_xact_lock(hashtext('legal:' || NEW.document));
  IF r.effective_at > clock_timestamp() AND EXISTS (
    SELECT 1 FROM legal_versions v JOIN legal_releases o ON o.id = v.release_id
     WHERE v.document = NEW.document AND v.id <> NEW.id
       AND o.status = 'announced' AND o.effective_at > clock_timestamp()
  ) THEN
    RAISE EXCEPTION '% already has an upcoming version', NEW.document USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION legal_texts_locked() RETURNS trigger AS $$
DECLARE
  published boolean;
BEGIN
  -- First lock the version, then look at it: a release that is still open in
  -- another transaction makes this wait, and this makes that release wait.
  SELECT bool_or(v.release_id IS NOT NULL) INTO published
    FROM (SELECT release_id FROM legal_versions
           WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.version_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.version_id END)
             FOR SHARE) v;
  IF published THEN
    RAISE EXCEPTION 'the texts of a published legal version cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

CREATE OR REPLACE TRIGGER legal_releases_locked BEFORE INSERT OR UPDATE OR DELETE ON legal_releases
  FOR EACH ROW EXECUTE FUNCTION legal_releases_locked();
CREATE OR REPLACE TRIGGER legal_versions_locked BEFORE INSERT OR UPDATE OR DELETE ON legal_versions
  FOR EACH ROW EXECUTE FUNCTION legal_versions_locked();
CREATE OR REPLACE TRIGGER legal_texts_locked BEFORE INSERT OR UPDATE OR DELETE ON legal_texts
  FOR EACH ROW EXECUTE FUNCTION legal_texts_locked();
CREATE OR REPLACE TRIGGER legal_events_append_only BEFORE UPDATE OR DELETE ON legal_events
  FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER org_consent_append_only BEFORE UPDATE OR DELETE ON org_consent
  FOR EACH ROW EXECUTE FUNCTION append_only();

CREATE OR REPLACE TRIGGER legal_releases_no_truncate BEFORE TRUNCATE ON legal_releases
  FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER legal_versions_no_truncate BEFORE TRUNCATE ON legal_versions
  FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER legal_texts_no_truncate BEFORE TRUNCATE ON legal_texts
  FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER legal_events_no_truncate BEFORE TRUNCATE ON legal_events
  FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER org_consent_no_truncate BEFORE TRUNCATE ON org_consent
  FOR EACH STATEMENT EXECUTE FUNCTION append_only();

-- ---------------------------------------------------------------------------
-- What the apps read
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW legal_published_versions AS
  SELECT v.id AS version_id, v.document, v.version, v.summary, v.facts, v.content_hash,
         r.change_type, r.urgent_ground, r.status, r.effective_at, r.announced_at
    FROM legal_versions v
    JOIN legal_releases r ON r.id = v.release_id;

CREATE OR REPLACE VIEW legal_published_texts AS
  SELECT t.version_id, v.document, v.version, t.locale, t.title, t.markdown, t.in_short,
         t.is_authoritative, t.translation_status
    FROM legal_texts t
    JOIN legal_versions v ON v.id = t.version_id
   WHERE v.release_id IS NOT NULL;

DO $$
DECLARE
  role text;
BEGIN
  FOREACH role IN ARRAY ARRAY['ob_app', 'ob_system'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
      EXECUTE format('GRANT SELECT ON legal_published_versions, legal_published_texts TO %I', role);
    END IF;
  END LOOP;
END
$$;
