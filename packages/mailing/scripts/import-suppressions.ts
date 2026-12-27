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
import { withTransaction } from "@openbookings/db";
import { replaceSuppressions, type Suppression } from "@openbookings/db/email-suppressions";
import { Lettermint } from "lettermint";
import { toSuppression } from "../src/suppressions";

const teamToken = process.env.LETTERMINT_TEAM_TOKEN?.trim();
if (!teamToken) throw new Error("LETTERMINT_TEAM_TOKEN is required: a team token that can read suppressions.");
const projectId = process.argv[2];

const listedAt = new Date();
const found: Suppression[] = [];
const projects = new Set<string>();
for await (const s of new Lettermint({ teamToken }).suppressions.iterate()) {
  if (s.project_id) projects.add(s.project_id);
  if (projectId && s.project_id && s.project_id !== projectId) continue;
  const suppression = toSuppression(s.id, s);
  if (suppression) found.push(suppression);
}
if (!projectId && projects.size > 1) {
  throw new Error(`Several projects have blocked addresses; pass the id of the one we send from: ${[...projects].join(", ")}`);
}

await withTransaction((client) => replaceSuppressions(found, listedAt, async (sql, values) => (await client.query(sql, values)).rows));
console.log(`${found.length} blocked addresses, domains and extensions in email_suppressions.`);
process.exit(0);
