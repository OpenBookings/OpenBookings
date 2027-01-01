import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queryable } from "@openbookings/db";
// By part: the package's index brings its pages along.
import { plainDashLists } from "@openbookings/legal/dash-list";
import { textsSoFar } from "@openbookings/legal/read";
import { legalSource } from "@openbookings/legal/source";
import { LEGAL_DOCUMENTS, type LegalDocument } from "@openbookings/legal/types";

/** One version of a legal text, in English. `read`: a file from the repo is opened only when a booking needs it. */
export type LegalVersionText = { version: string; /** YYYY-MM-DD in Amsterdam */ effectiveFrom: string; read: () => string; /** The cancellation rules the version names; only known from the database. */ rules?: string };

/** Every version that has taken effect, newest first: the first one is in force. */
export type LegalTexts = Readonly<Record<LegalDocument, readonly LegalVersionText[]>>;

/** Where the repo keeps the versions of each text: the list, and a folder per version. */
const REPO: Record<LegalDocument, { registry: string; folder: string }> = {
  terms: { registry: "apps/web/lib/legal/documents.ts", folder: "apps/web/content/legal/terms" },
  privacy: { registry: "apps/web/lib/legal/documents.ts", folder: "apps/web/content/legal/privacy" },
  "host-agreement": { registry: "apps/business/lib/legal/host-agreement.ts", folder: "apps/business/content/legal/host-agreement" },
  "host-privacy": { registry: "apps/business/lib/legal/host-privacy.ts", folder: "apps/business/content/legal/host-privacy" },
};

/** The versions a registry file lists, in its order: newest first (its tests check that). */
function registered(source: string, document: LegalDocument): { version: string; effectiveFrom: string }[] {
  // The guest registry holds two documents: from this one's slug to the next one's. A host registry holds one.
  const part = source.split(/(?=\bslug:\s*")/).find((p) => p.startsWith(`slug: "${document}",`)) ?? (document.startsWith("host-") ? source : "");
  return [...part.matchAll(/\bversion:\s*"([^"]+)",\s*effectiveFrom:\s*"([^"]+)"/g)].map((m) => ({ version: m[1]!, effectiveFrom: m[2]! }));
}

/** The published texts in the repository. Throws when a list or the current text can't be read: no guess at what is in force. */
export function repoLegalTexts(root: string): LegalTexts {
  const versionsOf = (document: LegalDocument): LegalVersionText[] => {
    const { registry, folder } = REPO[document];
    const versions = registered(readFileSync(join(root, registry), "utf8"), document);
    if (versions.length === 0) throw new Error(`No published versions of ${document} in ${registry}`);
    return versions.map((v) => ({ ...v, read: () => plainDashLists(readFileSync(join(root, folder, v.version, "en.mdx"), "utf8")) }));
  };
  return { "host-agreement": versionsOf("host-agreement"), "host-privacy": versionsOf("host-privacy"), terms: versionsOf("terms"), privacy: versionsOf("privacy") };
}

/** Each text from where LEGAL_SOURCE says it is. */
export async function loadLegalTexts(db: Queryable, root: string): Promise<LegalTexts> {
  const texts = { ...repoLegalTexts(root) };
  for (const document of LEGAL_DOCUMENTS.filter((d) => legalSource(d) === "db")) {
    texts[document] = (await textsSoFar(db, document)).map(({ version, effectiveAt, markdown, facts }) => ({ version, rules: facts.cancellationPolicy, effectiveFrom: amsterdamDate(effectiveAt), read: () => markdown }));
  }
  return texts;
}

/** sv-SE writes a date as YYYY-MM-DD. */
export const amsterdamDate = (at: Date) => at.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

/** The version in force on `date` (YYYY-MM-DD), null when none was. */
export const versionOn = (versions: readonly LegalVersionText[], date: string): string | null => versions.find((v) => v.effectiveFrom <= date)?.version ?? null;
