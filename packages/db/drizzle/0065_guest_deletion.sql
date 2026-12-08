-- 0065_guest_deletion — guest account deletion that works with kept records.
--
-- Deleting a guest who had ever booked, paid or written to a hotel failed: the
-- user row is referenced by bookings and message_threads, whose foreign keys
-- had no ON DELETE action, so Better Auth's DELETE hit 23503 and the account
-- stayed (while the anonymisation before it had already run).
--
-- The fix (apps/web/lib/account/deletion.ts): those records are moved to a new
-- row that stands in for the deleted guest — a tombstone, marked by
-- `deleted_at`, with no name, a non-routable `deleted+<id>@invalid` address
-- and no way to sign in — and the guest's own row is then deleted, taking
-- sessions, sign-in accounts, passkeys and guest_profile with it (CASCADE).
-- The address is free again for a new sign-up.
--
-- `deleted_at` is only ever set on such tombstones. Code that emails or shows
-- a guest checks it (packages/db/src/deleted-users.ts); the sign-in hook
-- refuses a session for it (packages/auth/src/shared.ts).
--
-- The foreign keys whose rows must outlive an account are made ON DELETE
-- RESTRICT, so an accidental hard delete fails loudly instead of relying on
-- the default. (NO ACTION and RESTRICT both refuse; RESTRICT states the intent
-- and can't be deferred.) NOT VALID + VALIDATE keeps the lock short.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the column; the foreign keys can go back to NO ACTION.

SET lock_timeout = '5s';

ALTER TABLE "user" ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT * FROM (VALUES
      ('bookings', 'bookings_user_id_fkey', 'user_id'),
      ('message_threads', 'message_threads_guest_id_fkey', 'guest_id'),
      ('message_threads', 'message_threads_host_id_fkey', 'host_id'),
      ('messages', 'messages_sender_id_fkey', 'sender_id'),
      ('properties', 'properties_owner_user_id_fkey', 'owner_user_id')
    ) AS t(tbl, name, col)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = fk.name AND conrelid = format('public.%I', fk.tbl)::regclass AND confdeltype = 'r'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', fk.tbl, fk.name);
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public."user"(id) ON DELETE RESTRICT NOT VALID',
        fk.tbl, fk.name, fk.col
      );
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', fk.tbl, fk.name);
    END IF;
  END LOOP;
END
$$;

-- The roles that read "user" through a column list (0049, 0054) check the
-- marker wherever they show or mail a guest: the apps, and the admin console
-- (its lifecycle actions send the booking emails). ob_auth and ob_system have
-- the whole table already.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['ob_app', 'ob_admin_read', 'ob_admin_write'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT (deleted_at) ON "user" TO %I', r);
    END IF;
  END LOOP;
END
$$;
