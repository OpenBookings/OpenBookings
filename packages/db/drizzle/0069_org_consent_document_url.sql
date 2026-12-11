-- 0069_org_consent_document_url — where the accepted Host Agreement text was
-- published, kept with the acceptance itself.
--
-- Until now the only record of that URL was the `org.provisioned` row in
-- audit_log (detail.hostAgreement.documentUrl), because org_consent had no
-- column for it. The security log is about to be kept for 2 years only
-- (packages/db/src/host-retention.ts), while an acceptance is kept as long as
-- the agreement runs and 7 years after: the evidence must not live in the log.
--
-- New acceptances write the column (apps/business/lib/provision-organization.ts);
-- the backfill below copies the URL from the audit row of each organisation's
-- provisioning onto the acceptance of the same document. Nothing is deleted.
--
-- 0049 revoked UPDATE on org_consent from ob_app; this migration runs as the
-- owner, and the app only ever inserts the column.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the column (the audit rows still hold the URL until purged).

SET lock_timeout = '5s';

ALTER TABLE org_consent ADD COLUMN IF NOT EXISTS document_url text NULL;

UPDATE org_consent oc
   SET document_url = a.detail->'hostAgreement'->>'documentUrl'
  FROM audit_log a
 WHERE a.action = 'org.provisioned'
   AND a.organization_id = oc.organization_id
   AND a.detail->'hostAgreement'->>'docId' = oc.doc_id
   AND a.detail->'hostAgreement'->>'documentUrl' IS NOT NULL
   AND oc.document_url IS NULL;
