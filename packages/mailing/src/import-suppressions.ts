import type { Suppression } from "@openbookings/db/email-suppressions";
import type { Lettermint, SuppressedRecipientData } from "lettermint";
import { toSuppression } from "./suppressions";

export type SuppressionImport = {
  lettermint: {
    projects: Pick<Lettermint["projects"], "retrieve">;
    suppressions: { iterate: () => AsyncIterable<SuppressedRecipientData> };
  };
  /** Needed when several of the team's projects have blocks. */
  projectId: string | undefined;
  add: (suppression: Suppression) => Promise<void>;
  ids: () => Promise<string[]>;
  remove: (ids: string[]) => Promise<void>;
};

/**
 * Makes our table match Lettermint's list, and returns how many blocks are on
 * it. The webhook keeps running meanwhile. A block lifted after we read the
 * list would come back when we add it, with no second event to clear it, so we
 * read the list again afterwards and drop what is no longer on it. Only rows
 * from before that second reading: one the webhook adds during it stays.
 */
export async function importSuppressions({ lettermint, projectId, add, ids, remove }: SuppressionImport): Promise<number> {
  // Throws for an unknown id, which would otherwise look like a project without blocks.
  if (projectId) await lettermint.projects.retrieve(projectId);

  for (const suppression of await listed(lettermint, projectId)) await add(suppression);

  const held = await ids();
  const current = await listed(lettermint, projectId);
  const currentIds = new Set(current.map((s) => s.id));
  await remove(held.filter((id) => !currentIds.has(id)));
  return current.length;
}

async function listed(lettermint: SuppressionImport["lettermint"], projectId: string | undefined): Promise<Suppression[]> {
  const found: Suppression[] = [];
  const projects = new Set<string>();
  for await (const s of lettermint.suppressions.iterate()) {
    if (s.project_id) projects.add(s.project_id);
    if (projectId && s.project_id && s.project_id !== projectId) continue;
    const suppression = toSuppression(s.id, s);
    if (suppression) found.push(suppression);
  }
  if (!projectId && projects.size > 1) {
    throw new Error(`Several projects have blocked addresses; pass the id of the one we send from: ${[...projects].join(", ")}`);
  }
  return found;
}
