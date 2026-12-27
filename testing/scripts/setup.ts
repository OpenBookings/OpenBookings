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

import { Client } from "pg";
import { createSchema, loadSeed, SEED_SIGN_TOKEN, withClient } from "../src/database";

const LOCAL_DEFAULT = "postgres://postgres:postgres@127.0.0.1:5433/openbookings";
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

async function reset(db: Client): Promise<void> {
  await db.query(`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  // The snapshot creates `app` (the RLS helpers, 0048) too; a second run
  // failed on it until it was dropped here as well.
  await db.query(`DROP SCHEMA IF EXISTS app CASCADE`);
  await db.query(`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.query(`CREATE SCHEMA public`);
}

async function main(): Promise<void> {
  const connectionString = process.env.TESTING_DATABASE_URL || LOCAL_DEFAULT;
  assertLocal(connectionString);
  const { hostname, port, pathname } = new URL(connectionString);
  console.log(`Setting up ${hostname}:${port || 5432}${pathname}`);

  await withClient(connectionString, reset);
  await createSchema(connectionString);
  await loadSeed(connectionString);

  console.log(`  sign request /sign/${SEED_SIGN_TOKEN} (for onboarding@openbookings.test's company)`);
  console.log("\nDone. Sign in as owner@openbookings.test (host) or guest@openbookings.test (guest).");
  console.log("The accounts and hotels are listed in testing/README.md.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
