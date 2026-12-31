-- 0087_booking_legal_versions — which Terms (guest) and Host Agreement a
-- booking was made under, on bookings. The cancellation rules' version is
-- already on each room (reservations.policy_version).
--
-- No backfill: NULL means the booking is from before this was kept, or its
-- hold was. A guessed value must not look like a recorded one.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS terms_version text,
  ADD COLUMN IF NOT EXISTS host_agreement_version text;
