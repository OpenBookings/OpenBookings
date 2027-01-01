import { getPool } from "@openbookings/db";
import { legalFile, noLegalFile } from "@openbookings/legal";
import { databaseDocument } from "@/components/legal/LegalPage";

type Context = { params: Promise<{ locale: string; doc: string; version: string; format: string }> };

/** <version address>.md and .json; next.config.ts sends them here. */
export async function GET(_request: Request, { params }: Context) {
  const { version, format, ...address } = await params;
  const target = databaseDocument(address);
  return target ? legalFile(getPool(), { ...target, version, format, visibility: "public" }) : noLegalFile();
}
