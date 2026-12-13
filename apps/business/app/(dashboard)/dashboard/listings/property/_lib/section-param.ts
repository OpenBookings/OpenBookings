import { SECTION_IDS, type SectionId } from "./types";

/** Old section ids that links and bookmarks may still carry. */
const RENAMED: Record<string, SectionId> = {
  // The Legal section became Contact when the company details moved to Billing.
  legal: "contact",
};

/**
 * The section `?section=` opens, so a link (the Overview checklist) lands on
 * the part of the editor it is about. Only a known section id counts; anything
 * else opens the first one, as before.
 */
export function sectionFromParam(value: string | string[] | undefined): SectionId {
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw !== undefined && Object.hasOwn(RENAMED, raw) ? RENAMED[raw] : raw;
  return (SECTION_IDS as readonly string[]).includes(first ?? "") ? (first as SectionId) : SECTION_IDS[0];
}
