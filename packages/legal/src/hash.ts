import { createHash } from "node:crypto";
import type { LegalDocument, LegalFacts, LegalText } from "./types";

/** Sorted keys at every depth, no undefined, LF line endings: the same before the insert and after jsonb. */
function canonical(value: unknown): unknown {
  if (typeof value === "string") return value.replace(/\r\n?/g, "\n");
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, canonical(v)]),
  );
}

/**
 * What a version says, in one value. Dates are left out, so postponing keeps it.
 * The prefix names the method: change the method and it becomes v2.
 */
export function contentHash(input: {
  document: LegalDocument;
  version: string;
  facts: LegalFacts;
  texts: readonly Pick<LegalText, "locale" | "title" | "markdown" | "inShort">[];
}): string {
  const texts = input.texts
    .map(({ locale, title, markdown, inShort }) => ({ locale, title, markdown, inShort }))
    .sort((a, b) => (a.locale < b.locale ? -1 : 1));
  const json = JSON.stringify(canonical({ document: input.document, version: input.version, facts: input.facts, texts }));
  return `v1:${createHash("sha256").update(json, "utf8").digest("hex")}`;
}
