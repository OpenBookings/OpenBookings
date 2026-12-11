-- 0071_host_onboarding_redesign — what the new host onboarding stores.
--
--  1. org_profile.tin: the company's tax identification number, which DAC7
--     reporting needs. Labelled "RSIN" for Dutch companies.
--  2. org_consent.signer_email and signed_via: who accepted the Host
--     Agreement and how, either the host themselves ('self') or someone the
--     host asked through a personal link ('link'). For a link, signed_by_user_id
--     stays the requesting host's id (the "Host account" of 11.6); the
--     signer has no account. Acceptances recorded before this migration have
--     neither. org_consent stays append-only for ob_app (0049); 0069 already
--     added document_url.
--  3. properties.declared_room_count: the room count the host gave at
--     onboarding (hotels need MIN_HOTEL_ROOMS, packages/authz
--     src/host-onboarding.ts).
--  4. properties.cancellation_tier_set_at: when the host chose the
--     cancellation tier. The tier defaults to Standard, so without this the
--     Go live checklist could not tell a choice from the default. Properties
--     created before the fixed cut-off below count as having chosen
--     (backfilled with created_at); the literal date keeps a replay from
--     touching properties created after it.
--  5. host_agreement_sign_requests: a host's request to someone else to
--     accept the Host Agreement for their company. One open request per
--     host; a new one replaces the old. Only the sha256 of the token is
--     stored (the raw token is in the email alone). The row is deleted when
--     the agreement is accepted or when it expires (SIGN_REQUEST_TTL_DAYS),
--     so it holds no acceptance; that is recorded in host_onboarding and
--     then org_consent.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the table and the columns.

SET lock_timeout = '5s';

ALTER TABLE org_profile ADD COLUMN IF NOT EXISTS tin text NULL;

ALTER TABLE org_consent ADD COLUMN IF NOT EXISTS signer_email text NULL;
ALTER TABLE org_consent ADD COLUMN IF NOT EXISTS signed_via text NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_consent_signed_via_check') THEN
    ALTER TABLE org_consent
      ADD CONSTRAINT org_consent_signed_via_check CHECK (signed_via IN ('self', 'link'));
  END IF;
END
$$;

ALTER TABLE properties ADD COLUMN IF NOT EXISTS declared_room_count integer NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'properties_declared_room_count_check') THEN
    ALTER TABLE properties
      ADD CONSTRAINT properties_declared_room_count_check CHECK (declared_room_count > 0);
  END IF;
END
$$;

ALTER TABLE properties ADD COLUMN IF NOT EXISTS cancellation_tier_set_at timestamptz NULL;
UPDATE properties
   SET cancellation_tier_set_at = created_at
 WHERE cancellation_tier_set_at IS NULL
   AND created_at < timestamptz '2026-12-12 00:00:00+00';

CREATE TABLE IF NOT EXISTS host_agreement_sign_requests (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by_user_id text        NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  signer_name          text        NOT NULL CHECK (length(signer_name) <= 200),
  signer_role          text        NOT NULL CHECK (length(signer_role) <= 200),
  signer_email         text        NOT NULL CHECK (length(signer_email) <= 320),
  -- The company named in the request, to refuse an acceptance after the host
  -- changed the company's legal name.
  legal_company_name   text        NOT NULL,
  -- The agreement version asked for (`host-agreement@<version>`).
  doc_id               text        NOT NULL,
  -- sha256 of the token, as hex.
  token_hash           text        NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at           timestamptz NOT NULL DEFAULT now(),
  last_sent_at         timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,
  -- One open request per host.
  CONSTRAINT host_agreement_sign_requests_requester_key UNIQUE (requested_by_user_id)
);

-- The expiry sweep.
CREATE INDEX IF NOT EXISTS host_agreement_sign_requests_expires_idx
  ON host_agreement_sign_requests (expires_at);

-- App roles (0049). The host's own pages (session) read and write their own
-- request through ob_app. The signer's page has no user: it finds the request
-- by token hash and must run as ob_system once the apps stop connecting as
-- the owner (today they still connect as neondb_owner).
ALTER TABLE host_agreement_sign_requests ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON host_agreement_sign_requests TO ob_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON host_agreement_sign_requests TO ob_app;
    DROP POLICY IF EXISTS ob_app_own ON host_agreement_sign_requests;
    CREATE POLICY ob_app_own ON host_agreement_sign_requests FOR ALL TO ob_app
      USING (requested_by_user_id = app.user_id())
      WITH CHECK (requested_by_user_id = app.user_id());
  END IF;
END
$$;
