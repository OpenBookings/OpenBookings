-- Hosts who accepted a Host Agreement while signing up, before it took effect:
-- they got no notice of it, so a new date or a withdrawal has to find them.
-- A view, so the admin console doesn't get to read the rest of their answers.
--
-- Safe to run again.

CREATE OR REPLACE VIEW legal_accepted_ahead AS
  SELECT h.user_id, accepted.doc_id
    FROM host_onboarding h
   CROSS JOIN LATERAL jsonb_object_keys(COALESCE(h.step_data #> '{legal-n-boring,upcomingAgreements}', '{}')) AS accepted(doc_id)
  UNION
  SELECT c.signed_by_user_id, c.doc_id FROM org_consent c WHERE c.acceptance_kind = 'upcoming';

DO $$
DECLARE
  r text;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('ob_admin_write', 'ob_system') LOOP
    EXECUTE format('GRANT SELECT ON legal_accepted_ahead TO %I', r);
  END LOOP;
END
$$;
