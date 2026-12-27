/**
 * Copies the addresses Lettermint already blocks into email_suppressions. Its
 * webhook only tells us about blocks from the day it exists. Run once, after
 * the webhook is set up; safe to run again, and then also drops the blocks
 * Lettermint has lifted.
 *
 *   LETTERMINT_TEAM_TOKEN=… bun run suppressions:import [project id]
 *
 * The project id is needed when the Lettermint team has several projects.
 * Prints counts, never addresses.
 */
import { query } from "@openbookings/db";
import { addSuppression, removeSuppressions, suppressionIds } from "@openbookings/db/email-suppressions";
import { Lettermint } from "lettermint";
import { importSuppressions } from "../src/import-suppressions";

const teamToken = process.env.LETTERMINT_TEAM_TOKEN?.trim();
if (!teamToken) throw new Error("LETTERMINT_TEAM_TOKEN is required: a team token that can read projects and suppressions.");

const count = await importSuppressions({
  lettermint: new Lettermint({ teamToken }),
  projectId: process.argv[2],
  add: (suppression) => addSuppression(suppression, query),
  ids: () => suppressionIds(query),
  remove: (ids) => removeSuppressions(ids, query),
});
console.log(`${count} blocked addresses, domains and extensions in email_suppressions.`);
process.exit(0);
