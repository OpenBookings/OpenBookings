/**
 * Builds a local test database from scratch:
 *
 *   1. wipes the database (local databases only, see `assertLocal`),
 *   2. creates the database roles the schema grants to, if missing, and
 *      loads the schema snapshot (testing/schema/schema.sql),
 *   3. applies the migrations newer than the snapshot,
 *   4. loads the seed files (testing/seed/*.sql, in name order), and
 *   5. runs each seeded booking through the same policy code checkout uses,
 *      then fills in its totals and commission, and gives a cancelled one
 *      the refund the cancellation rules give it.
 *
 *   bun run testing:setup
 *
 * Connects to TESTING_DATABASE_URL, or otherwise to the Postgres from
 * testing/docker-compose.yml. DATABASE_URL is ignored on purpose: it often
 * points at a shared database, and this script wipes what it connects to.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { SIGN_REQUEST_TTL_DAYS } from "@openbookings/authz/host-onboarding";
import { RATES_TAX_INCLUSIVE_DOC_ID } from "@openbookings/authz/rates-doc";
import { commissionSplit } from "@openbookings/billing/commission";
import { confirmBookingPolicy } from "@openbookings/db";
import { loadBookingState, planCancellation } from "@openbookings/db/booking-lifecycle";
import { currentLegal } from "@openbookings/site-config/legal";
import { PENDING_MIGRATIONS, pendingMigrationSql } from "../../packages/db/src/testing/pending-migrations";
import { applicationFeeCents } from "@openbookings/stripe/fees";
import { DEFAULT_COMMISSION_RATE } from "@openbookings/stripe/commission-rate";

const LOCAL_DEFAULT = "postgres://postgres:postgres@127.0.0.1:5433/openbookings";
const COMMISSION_RATE = DEFAULT_COMMISSION_RATE;
/**
 * The link token of the seeded request to accept the Host Agreement for
 * seed-user-onboarding's company: open /sign/<token> on the business app.
 * Only its sha256 is stored, as the app does. Made up; local data only.
 */
const SEED_SIGN_TOKEN = "seed-sign-request-token-for-local-test-only";
/** The hotel that gets STRIPE_CONNECT_ACCOUNT_ID, so it can take a test payment. */
const CHECKOUT_PROPERTY_ID = "5eed1000-0000-4000-8000-000000000001";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

/**
 * This script drops every table, so it refuses anything but a database on
 * this machine. There is no override on purpose: never point it at a shared
 * or hosted database.
 */
function assertLocal(connectionString: string): void {
  const { hostname } = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
    throw new Error(
      `Refusing to reset ${hostname}: testing:setup wipes the database and only runs against localhost.`,
    );
  }
}

async function withClient<T>(connectionString: string, fn: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

async function reset(db: Client): Promise<void> {
  await db.query(`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  // The snapshot creates `app` (the RLS helpers, 0048) too; a second run
  // failed on it until it was dropped here as well.
  await db.query(`DROP SCHEMA IF EXISTS app CASCADE`);
  await db.query(`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.query(`CREATE SCHEMA public`);
}

/**
 * The roles the schema's grants and row-level policies name (0049, 0054).
 * A schema dump names them but does not create them, so on a fresh Postgres
 * the snapshot failed on `role "ob_app" does not exist`. Created bare (no
 * LOGIN), with the attributes and memberships the migrations give them.
 * Roles belong to the server, not the database, so this runs every time and
 * changes nothing the second time.
 */
const CREATE_ROLES = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN CREATE ROLE ob_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_web') THEN CREATE ROLE ob_web NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_business') THEN CREATE ROLE ob_business NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_auth') THEN CREATE ROLE ob_auth NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN CREATE ROLE ob_system NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_admin_read') THEN CREATE ROLE ob_admin_read NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_admin_write') THEN CREATE ROLE ob_admin_write NOLOGIN; END IF;
  ALTER ROLE ob_app NOBYPASSRLS;
  ALTER ROLE ob_web NOBYPASSRLS;
  ALTER ROLE ob_business NOBYPASSRLS;
  ALTER ROLE ob_auth BYPASSRLS;
  ALTER ROLE ob_system BYPASSRLS;
  ALTER ROLE ob_admin_read BYPASSRLS;
  ALTER ROLE ob_admin_write BYPASSRLS;
  GRANT ob_app TO ob_web, ob_business;
  EXECUTE format('GRANT ob_web, ob_business, ob_admin_read, ob_admin_write TO %I WITH INHERIT FALSE, SET TRUE', current_user);
END
$$;`;

/**
 * A seeded booking cancelled by its guest gets the refund the app would have
 * made: the same policy plan the cancel button runs, at the moment it was
 * cancelled, recorded as paid out. Without it the booking page says nothing
 * was refunded on a free cancellation.
 */
async function seedRefunds(db: Client): Promise<number> {
  const { rows: cancelled } = await db.query<{ id: string; user_id: string; cancelled_at: Date }>(
    `SELECT b.id, b.user_id, b.cancelled_at FROM bookings b
      WHERE b.id::text LIKE '5eed400_-0000-4000-8000-%' AND b.status = 'cancelled' AND b.cancelled_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.booking_id = b.id)
      ORDER BY b.id`,
  );
  let count = 0;
  for (const booking of cancelled) {
    const state = await loadBookingState(db, booking.id, booking.cancelled_at, false, "guest");
    if (!state) continue;
    // Planned as just before the cancel: the seed already marks the rooms cancelled.
    const plan = planCancellation({
      rooms: state.rooms.map((room) => ({ ...room, cancelledAt: null })),
      reservationIds: null,
      actor: "guest",
      now: booking.cancelled_at,
    });
    if (!plan.ok) throw new Error(`Seed booking ${booking.id} can't be refunded: ${plan.error}`);
    for (const room of plan.rooms) {
      if (!(room.refund.totalCents > 0)) continue;
      await db.query(
        `INSERT INTO refunds
           (booking_id, reservation_id, reason, accommodation_cents, tourist_tax_cents, amount_cents,
            breakdown, status, stripe_refund_id, idempotency_key, created_by, created_at, last_attempt_at)
         VALUES ($1, $2, $3::refund_reason, $4::bigint, $5::bigint, $4::bigint + $5::bigint,
                 $6::jsonb, 'succeeded', $7, $8, $9, $10, $10)`,
        [
          booking.id,
          room.reservationId,
          room.reason,
          room.refund.accommodationCents,
          room.refund.touristTaxCents,
          JSON.stringify(room.result),
          `re_seed_${booking.id.slice(0, 8)}`,
          `refund:${room.reservationId}:${room.reason}`,
          booking.user_id,
          booking.cancelled_at,
        ],
      );
      count++;
    }
  }
  return count;
}

async function seedBookings(db: Client): Promise<number> {
  const { rows: bookings } = await db.query<{ id: string; confirmed_at: Date }>(
    `SELECT id, COALESCE(confirmed_at, created_at) AS confirmed_at
       FROM bookings WHERE id::text LIKE '5eed400_-0000-4000-8000-%' ORDER BY id`,
  );

  for (const booking of bookings) {
    // Cancellation windows, per-night prices and tourist tax, exactly as a
    // real booking gets them when it is paid.
    await confirmBookingPolicy(db, { bookingId: booking.id, confirmedAt: booking.confirmed_at });

    const { rows } = await db.query<{ rooms_cents: string; tax_cents: string }>(
      `SELECT COALESCE(sum((SELECT sum((n->>'priceCents')::bigint) FROM jsonb_array_elements(nights) n)), 0) AS rooms_cents,
              COALESCE(sum(tourist_tax_cents), 0) AS tax_cents
         FROM reservations WHERE booking_id = $1`,
      [booking.id],
    );
    const roomsCents = Number(rows[0]!.rooms_cents);
    const taxCents = Number(rows[0]!.tax_cents);
    const commissionCents = applicationFeeCents(roomsCents, COMMISSION_RATE);
    const split = commissionSplit({ feeCents: commissionCents, treatment: "NL_DOMESTIC" });

    await db.query(
      `UPDATE bookings
          SET rooms_total_cents = $2, tourist_tax_cents = $3, total_cents = $2::bigint + $3::bigint,
              commission_cents = $4, commission_rate = $5, commission_vat_treatment = 'NL_DOMESTIC',
              commission_net_cents = $6, commission_vat_cents = $7
        WHERE id = $1`,
      [booking.id, roomsCents, taxCents, commissionCents, COMMISSION_RATE, split.netCents, split.vatCents],
    );
  }
  return bookings.length;
}

async function main(): Promise<void> {
  const connectionString = process.env.TESTING_DATABASE_URL || LOCAL_DEFAULT;
  assertLocal(connectionString);
  const { hostname, port, pathname } = new URL(connectionString);
  console.log(`Setting up ${hostname}:${port || 5432}${pathname}`);

  await withClient(connectionString, async (db) => {
    await reset(db);
    await db.query(CREATE_ROLES);
    // The snapshot sets search_path to '' for the session; a fresh client
    // below starts clean.
    await db.query(read("schema/schema.sql"));
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_catalog.pg_tables WHERE schemaname = 'public'`,
    );
    console.log(`  schema       ${rows[0]!.n} tables`);
  });

  await withClient(connectionString, async (db) => {
    await db.query("BEGIN");
    for (const file of PENDING_MIGRATIONS) await db.query(pendingMigrationSql(file));
    await db.query("COMMIT");
    console.log(`  migrations   ${PENDING_MIGRATIONS.length} applied on top of the snapshot`);

    await db.query("BEGIN");
    const seeds = readdirSync(fileURLToPath(new URL("seed/", root)))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of seeds) await db.query(read(`seed/${file}`));

    // In code rather than SQL, so they follow the app's constants.
    await db.query(
      `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signer_role_title, signed_at)
       VALUES ('seed-org-lantern', $1, 'seed-user-owner', 'Sanne de Vries', 'Owner', now() - interval '118 days')`,
      [RATES_TAX_INCLUSIVE_DOC_ID],
    );
    // The open sign request: for the agreement in force (without settings here,
    // the one in apps/business/.env.example), expiring like a fresh one.
    const agreement = await currentLegal("host-agreement");
    await db.query(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id,
          token_hash, created_at, last_sent_at, expires_at)
       VALUES ('seed-user-onboarding', 'Joris Peeters', 'Director', 'signer@openbookings.test',
               'Harbour Light Hotels B.V.', $1, $2, now() - interval '1 day', now() - interval '1 day',
               now() - interval '1 day' + make_interval(days => $3))`,
      [agreement?.docId ?? "operator-host-agreement@1", createHash("sha256").update(SEED_SIGN_TOKEN, "utf8").digest("hex"), SIGN_REQUEST_TTL_DAYS],
    );
    const account = process.env.STRIPE_CONNECT_ACCOUNT_ID?.trim();
    if (account) {
      await db.query(`UPDATE properties SET stripe_account_id = $2 WHERE id = $1`, [CHECKOUT_PROPERTY_ID, account]);
    }
    const bookings = await seedBookings(db);
    const refunds = await seedRefunds(db);
    await db.query("COMMIT");

    console.log(`  seed         ${seeds.join(", ")}`);
    console.log(`  bookings     ${bookings} run through the booking policy`);
    console.log(`  refunds      ${refunds} for cancelled bookings, by the cancellation rules`);
    console.log(
      account
        ? `  stripe       Canal Lantern Hotel takes payments on ${account}`
        : "  stripe       STRIPE_CONNECT_ACCOUNT_ID not set: seeded hotels can't take a test payment (demo hotels still can)",
    );
  });

  console.log(`  sign request /sign/${SEED_SIGN_TOKEN} (for onboarding@openbookings.test's company)`);
  console.log("\nDone. Sign in as owner@openbookings.test (host) or guest@openbookings.test (guest).");
  console.log("The accounts and hotels are listed in testing/README.md.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
