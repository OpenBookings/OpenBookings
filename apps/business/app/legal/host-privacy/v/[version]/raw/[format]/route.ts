import { getPool } from "@openbookings/db";
import { legalFile, legalSource, noLegalFile } from "@openbookings/legal";

type Context = { params: Promise<{ version: string; format: string }> };

/** <version address>.md and .json; next.config.ts sends them here. Public, like the notice itself. */
export async function GET(_request: Request, { params }: Context) {
  const { version, format } = await params;
  if (legalSource("host-privacy") !== "db") return noLegalFile();
  return legalFile(getPool(), { document: "host-privacy", locale: "en", version, format, visibility: "public" });
}
