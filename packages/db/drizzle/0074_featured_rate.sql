-- 0074_featured_rate — the one rate a host features on each room.
--
-- A host stars one rate per room (the rooms dashboard's Rates section), and
-- the hotel page shows it first, under its own name and description, with
-- its version on the other cancellation terms beside it. Featuring changes
-- the order only: no price, saving claim or rule depends on it.
--
-- One nullable column on rooms keeps it to one per room without a second
-- table or a uniqueness rule. The rooms dashboard checks that the rate is on
-- that room before it writes; archiving the rate clears the column in the
-- same transaction (mutations.ts archiveRate), and the foreign key clears it
-- if a rate row is ever deleted. A duplicated rate is a new row, so it is
-- never featured.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the column.

SET lock_timeout = '5s';

-- The column comes with its foreign key, so a replay that finds the column
-- adds neither again. Table-level grants (0049) already cover a new column.
ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS featured_rate_plan_id uuid NULL
  REFERENCES rate_plans(id) ON DELETE SET NULL;
