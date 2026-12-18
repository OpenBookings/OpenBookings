-- 0077_drop_limited_tier — remove the unused 'limited' cancellation tier.
--
-- 0027 created cancellation_tier as ('flex', 'standard') and
-- reservation_cancellation_tier as ('flex', 'standard', 'non_refundable').
-- Some databases also carry a 'limited' value, added by hand before Annex B
-- settled on Flex and Standard. No migration adds it, no code writes or
-- reads it (schema.ts lists only the Annex B tiers), so it only invites a
-- value the price engine cannot handle.
--
-- Postgres cannot drop an enum value, so each type is rebuilt: renamed, created
-- again without 'limited', the column moved over, the old type dropped.
-- Only where 'limited' exists: on a database that never had it, nothing runs.
-- A row that holds 'limited' stops the migration with an error instead of
-- being guessed into another tier.
--
-- Rollback-safe: the previous release never writes 'limited' either.
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'cancellation_tier' AND e.enumlabel = 'limited'
  ) THEN
    IF EXISTS (SELECT 1 FROM properties WHERE cancellation_tier::text = 'limited') THEN
      RAISE EXCEPTION 'properties.cancellation_tier holds ''limited'': move those properties to flex or standard first';
    END IF;
    ALTER TYPE cancellation_tier RENAME TO cancellation_tier_0077_old;
    CREATE TYPE cancellation_tier AS ENUM ('flex', 'standard');
    ALTER TABLE properties ALTER COLUMN cancellation_tier DROP DEFAULT;
    ALTER TABLE properties
      ALTER COLUMN cancellation_tier TYPE cancellation_tier
      USING cancellation_tier::text::cancellation_tier;
    ALTER TABLE properties ALTER COLUMN cancellation_tier SET DEFAULT 'standard';
    DROP TYPE cancellation_tier_0077_old;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'reservation_cancellation_tier' AND e.enumlabel = 'limited'
  ) THEN
    IF EXISTS (SELECT 1 FROM reservations WHERE cancellation_tier::text = 'limited') THEN
      RAISE EXCEPTION 'reservations.cancellation_tier holds ''limited'': fix those reservations first';
    END IF;
    ALTER TYPE reservation_cancellation_tier RENAME TO reservation_cancellation_tier_0077_old;
    CREATE TYPE reservation_cancellation_tier AS ENUM ('flex', 'standard', 'non_refundable');
    ALTER TABLE reservations
      ALTER COLUMN cancellation_tier TYPE reservation_cancellation_tier
      USING cancellation_tier::text::reservation_cancellation_tier;
    DROP TYPE reservation_cancellation_tier_0077_old;
  END IF;
END $$;
