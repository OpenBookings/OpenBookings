-- 0073_company_ids_eu — the company numbers of hosts from every EU country.
--
-- The onboarding company step now follows the company's country: local
-- names for its numbers, the VAT number's digits where they are the
-- registration or tax number, and a check digit where the country has one
-- (apps/business/lib/onboarding/company-ids).
--
--  1. org_profile.tin_country: the country that issued the tax
--     identification number (DAC7 reports it). The company's own country
--     unless the host says otherwise. NULL for organisations from before
--     this migration: their TIN was issued by their billing country.
--  2. org_profile.registration_court: for a German company, the court whose
--     register holds it ("Amtsgericht München"); NULL elsewhere.
--  3. org_profile.kvk_number keeps holding the registration number, also for
--     companies outside the Netherlands (enterprise number, SIREN, HRB …).
--     The column keeps its name.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the two columns.

SET lock_timeout = '5s';

ALTER TABLE org_profile ADD COLUMN IF NOT EXISTS tin_country char(2) NULL;
ALTER TABLE org_profile ADD COLUMN IF NOT EXISTS registration_court text NULL;

COMMENT ON COLUMN org_profile.kvk_number IS
  'The company registration number under its local name (KvK number in NL, enterprise number in BE, SIREN in FR, HRB number in DE, …). Named after the Dutch one for history.';
COMMENT ON COLUMN org_profile.tin_country IS
  'ISO 3166 code of the country that issued org_profile.tin (DAC7). NULL: the billing country.';
COMMENT ON COLUMN org_profile.registration_court IS
  'Germany: the register court (Registergericht) of the registration number. NULL elsewhere.';
