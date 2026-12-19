-- 0078_tourist_tax_unstayed_nights — tourist tax on nights paid for but not
-- stayed, and refunds on a no-show (Host Agreement 1.10, Annex B rev. 4).
--
-- Tourist tax for a night the guest doesn't stay is now refunded: on a no-show
-- (every night) and after leaving early (the unused nights). Some towns
-- (Berlin) also tax nights that were paid for but not stayed; there the host
-- turns this on for its tourist tax rule, and the tax for those nights is kept
-- unless the hotel refunds their room price. Off by default.
--
--   tourist_tax_rules.taxes_unstayed_nights  boolean, default false
--
-- A no-show now refunds that tourist tax, so a refund can have the reason
-- 'no_show'.
--
-- NOTE: `ALTER TYPE ... ADD VALUE` adds 'no_show', but Postgres won't let a
-- transaction use a value it added itself. Tests that write a no-show refund
-- need this file applied to their database before they run (CI applies the
-- pending migrations up front).
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE tourist_tax_rules ADD COLUMN IF NOT EXISTS taxes_unstayed_nights boolean NOT NULL DEFAULT false;

ALTER TYPE "refund_reason" ADD VALUE IF NOT EXISTS 'no_show';
