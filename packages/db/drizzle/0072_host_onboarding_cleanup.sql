-- 0072_host_onboarding_cleanup — delete the onboarding scratchpad of finished wizards.
--
-- From the new host onboarding on, completeOnboarding deletes the user's
-- host_onboarding row when onboarding completes (owner decision). This
-- removes the rows of wizards that finished before that, and the empty rows
-- the test data used to insert for its completed hosts (P10):
--
--  1. Archive first. A finished row whose old legal step holds agreement
--     records (hostAgreement, partnerAgreement, dpa, ratesInclusive,
--     previousAttempts) gets one audit_log row 'onboarding.scratchpad-archived'
--     with exactly those keys, on the organisation it finished into. Most of
--     it is already in org_consent; the old "Partner Agreement" clicks and
--     earlier attempts never were. One archive per user, so a replay adds
--     nothing.
--  2. Delete the finished rows: the row's Stripe account is on an
--     organisation that completed onboarding.
--  3. Delete empty rows (step_data = '{}') of users who belong to a completed
--     organisation.
--
-- Never deleted: a row that holds step data whose Stripe account is on no
-- completed organisation (or has none). That is a wizard in progress, also
-- when its user is a member of another organisation.
--
-- host_onboarding.onboarding_completed_at stays for now (P7): the previous
-- release still writes it, so a rollback keeps working. A later migration
-- drops it.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Not reversible: the deleted rows are gone; their agreement records are in
-- org_consent and in the archive rows.

SET lock_timeout = '5s';

-- 1. Archive.
INSERT INTO audit_log (action, actor_user_id, organization_id, detail)
SELECT 'onboarding.scratchpad-archived',
       f.user_id,
       f.organization_id,
       jsonb_build_object(
         'legal-n-boring',
         (SELECT jsonb_object_agg(kv.key, kv.value)
            FROM jsonb_each(f.legal) AS kv
           WHERE kv.key IN ('hostAgreement', 'partnerAgreement', 'dpa', 'ratesInclusive', 'previousAttempts'))
       )
  FROM (
    SELECT DISTINCT ON (ho.user_id)
           ho.user_id,
           op.organization_id,
           ho.step_data -> 'legal-n-boring' AS legal
      FROM host_onboarding ho
      JOIN org_profile op
        ON op.stripe_account_id = ho.step_data ->> 'stripe_account_id'
       AND op.onboarding_completed_at IS NOT NULL
     WHERE jsonb_typeof(ho.step_data -> 'legal-n-boring') = 'object'
       AND (ho.step_data -> 'legal-n-boring') ?| ARRAY['hostAgreement', 'partnerAgreement', 'dpa', 'ratesInclusive', 'previousAttempts']
     ORDER BY ho.user_id, op.onboarding_completed_at
  ) AS f
 WHERE NOT EXISTS (
   SELECT 1 FROM audit_log a
    WHERE a.action = 'onboarding.scratchpad-archived' AND a.actor_user_id = f.user_id
 );

-- 2. Finished wizards.
DELETE FROM host_onboarding ho
 USING org_profile op
 WHERE op.stripe_account_id = ho.step_data ->> 'stripe_account_id'
   AND op.onboarding_completed_at IS NOT NULL;

-- 3. Empty rows of members of a completed organisation.
DELETE FROM host_onboarding ho
 WHERE ho.step_data = '{}'::jsonb
   AND EXISTS (
     SELECT 1 FROM "member" m
       JOIN org_profile op ON op.organization_id = m."organizationId"
      WHERE m."userId" = ho.user_id AND op.onboarding_completed_at IS NOT NULL
   );
