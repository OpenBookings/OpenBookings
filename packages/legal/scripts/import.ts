/**
 * Puts the published legal texts from both apps' repos in the database. Safe to
 * run again: what is there is compared, and a difference stops everything.
 * Published versions can't be removed afterwards, hence the --yes.
 *
 *   DATABASE_URL_DIRECT=… bun run --cwd packages/legal import [--yes]
 */
import { Client } from "pg";
import { legalImportEntries as businessEntries } from "../../../apps/business/lib/legal/import-entries";
import { legalImportEntries as webEntries } from "../../../apps/web/lib/legal/import-entries";
import { importLegalVersions } from "../src/import";

const connectionString = process.env.DATABASE_URL_DIRECT;
if (!connectionString) throw new Error("Set DATABASE_URL_DIRECT");

const db = new Client({ connectionString });
if (db.host !== "127.0.0.1" && !process.argv.includes("--yes")) {
  throw new Error(`This publishes the legal texts in ${db.database} on ${db.host}, for good. Add --yes to do it.`);
}

await db.connect();
try {
  await db.query("BEGIN");
  const { added, unchanged } = await importLegalVersions(db, [...businessEntries(), ...webEntries()]);
  await db.query("COMMIT");
  console.log(`added ${added.length}, unchanged ${unchanged.length}`);
} catch (error) {
  await db.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await db.end();
}
