import { LEGAL_DOCUMENTS, type LegalDocument } from "./types";

/**
 * Where a document's pages read from: LEGAL_SOURCE is "repo" (the default),
 * "db", or the documents to read from the database ("host-agreement,terms").
 */
export function legalSource(document: LegalDocument, env: Readonly<Record<string, string | undefined>> = process.env): "repo" | "db" {
  const value = env.LEGAL_SOURCE?.trim() || "repo";
  if (value === "repo" || value === "db") return value;
  const listed = value.split(",").map((name) => name.trim());
  const unknown = listed.find((name) => !(LEGAL_DOCUMENTS as readonly string[]).includes(name));
  if (unknown !== undefined) throw new Error(`LEGAL_SOURCE names "${unknown}". Use repo, db, or any of: ${LEGAL_DOCUMENTS.join(", ")}`);
  return listed.includes(document) ? "db" : "repo";
}

/** For /api/health: the admin console doesn't announce a text whose pages still come from the repo. */
export const documentsFromDatabase = (): LegalDocument[] => LEGAL_DOCUMENTS.filter((document) => legalSource(document) === "db");
