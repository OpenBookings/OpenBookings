import { LEGAL_SLUGS, legalUrl, type LegalSlug } from "@openbookings/site-config/legal";
import { notFound, redirect } from "next/navigation";

const isLegalSlug = (doc: string): doc is LegalSlug => (LEGAL_SLUGS as readonly string[]).includes(doc);

/** The legal texts are on the legal site, or an operator's own. `/legal/<language>/<document>` stays for the links to it. */
export function redirectToLegal(doc: string, version?: string): never {
  const url = isLegalSlug(doc) ? legalUrl(doc, { version }) : null;
  if (!url) notFound();
  redirect(url);
}
