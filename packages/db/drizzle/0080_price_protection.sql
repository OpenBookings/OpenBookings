-- 0080_price_protection — a lowest price per room, and a history of price changes.
--
--   rooms.min_price_cents
--                  the least a night in this room may cost, before extra guests
--                  and tourist tax. NULL = none set. The pricing engine
--                  (packages/pricing) lifts a night to it as its last step; the
--                  business app refuses a base or date price under it.
--   price_changes  what a base price, date price or lowest price was before and
--                  after a host changed it, so a wrong price can be put back.
--                  Rows of one save share a change_set_id. Date prices get one
--                  row per run of nights with the same old and new price; a
--                  NULL before or after means there was, or is, none of its own.
--
-- changed_by is a staff member's user id, so the host-retention job deletes
-- rows after PRICE_HISTORY_RETENTION_YEARS (packages/db/src/host-retention.ts).
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the table and the column.

SET lock_timeout = '5s';

-- Table-level grants (0049) already cover a new column.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS min_price_cents bigint NULL;
ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_min_price_cents_check;
ALTER TABLE rooms ADD CONSTRAINT rooms_min_price_cents_check CHECK (min_price_cents > 0);

CREATE TABLE IF NOT EXISTS price_changes (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  change_set_id         uuid        NOT NULL,
  property_id           uuid        NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id               uuid        NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  -- NULL for a lowest price, which is the room's.
  rate_plan_id          uuid        NULL REFERENCES rate_plans(id) ON DELETE CASCADE,
  kind                  text        NOT NULL,
  -- Both set for date prices only, both inclusive.
  start_date            date        NULL,
  end_date              date        NULL,
  before_cents          bigint      NULL,
  after_cents           bigint      NULL,
  before_label          text        NULL,
  after_label           text        NULL,
  -- Better Auth user id, as rate_overrides.created_by.
  changed_by            text        NOT NULL,
  undoes_change_set_id  uuid        NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT price_changes_kind_check CHECK (kind IN ('base', 'dates', 'lowest_price')),
  CONSTRAINT price_changes_shape_check CHECK (
    (kind = 'lowest_price') = (rate_plan_id IS NULL)
    AND (kind = 'dates') = (start_date IS NOT NULL)
    AND (start_date IS NULL) = (end_date IS NULL)
    AND (start_date IS NULL OR end_date >= start_date)
  )
);

CREATE INDEX IF NOT EXISTS price_changes_property_idx ON price_changes (property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS price_changes_set_idx ON price_changes (change_set_id);
CREATE INDEX IF NOT EXISTS price_changes_undoes_idx ON price_changes (undoes_change_set_id)
  WHERE undoes_change_set_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS price_changes_created_idx ON price_changes (created_at);

-- App roles (0049): the business app (ob_app) and the retention job (ob_system).
-- No row-level security, as for rate_overrides: no guest data, and every query
-- is scoped to the current hotel.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON price_changes TO ob_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    GRANT SELECT, INSERT ON price_changes TO ob_app;
  END IF;
END
$$;
