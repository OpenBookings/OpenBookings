import { SECTION_IDS, type SectionId } from "./types";

/**
 * The section `?section=` opens, so a link (the Overview checklist) lands on
 * the part of the editor it is about. Only a known section id counts; anything
 * else opens the first one, as before.
 */
export function sectionFromParam(value: string | string[] | undefined): SectionId {
  const first = Array.isArray(value) ? value[0] : value;
  return (SECTION_IDS as readonly string[]).includes(first ?? "") ? (first as SectionId) : SECTION_IDS[0];
}
