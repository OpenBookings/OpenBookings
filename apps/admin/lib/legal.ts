import "server-only";
import type { Pool } from "pg";
import { LegalMarkdownError } from "@openbookings/legal";
import {
  checkRelease,
  countRecipients,
  draftChanges,
  runningApps,
  type Draft,
  type DraftChanges,
  type ReleaseInput,
  type RunningApp,
} from "@openbookings/legal/admin";

/** What runs now, for the check before announcing. */
export function askApps(env: Record<string, string | undefined> = process.env, get: typeof fetch = fetch): Promise<RunningApp[]> {
  const at = (origin: string | undefined, path: string) => (URL.canParse(path, origin?.trim()) ? new URL(path, origin!.trim()).href : undefined);
  return runningApps(
    {
      web: at(env.ADMIN_WEB_URL, "/api/health"),
      business: at(env.ADMIN_BUSINESS_URL, "/api/health"),
      "support-bot": at(env.ADMIN_SUPPORT_URL, "/"),
    },
    get,
  );
}

export type ReleasePreview = {
  problems: string[];
  recipients: number;
  changes: (Pick<Draft, "document" | "version" | "summary"> & DraftChanges)[];
};

/** The last look before announcing: what stands in the way, what changes and who hears of it. Writes nothing. */
export async function previewRelease(db: Pick<Pool, "query">, input: ReleaseInput, apps: RunningApp[]): Promise<ReleasePreview> {
  const { problems, versions } = await checkRelease(db, input, apps);
  const changes: ReleasePreview["changes"] = [];
  for (const draft of versions) {
    try {
      changes.push({ document: draft.document, version: draft.version, summary: draft.summary, ...(await draftChanges(db, draft)) });
    } catch (error) {
      // Already one of the problems.
      if (!(error instanceof LegalMarkdownError)) throw error;
    }
  }
  return { problems, changes, recipients: input.changeType === "editorial" ? 0 : await countRecipients(db, versions.map((v) => v.document)) };
}
