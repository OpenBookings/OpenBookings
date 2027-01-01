import { hostAgreementVersionPath } from "@openbookings/authz/host-agreement";
import { getPool } from "@openbookings/db";
import { legalFile, legalSource, noLegalFile, signInFirst } from "@openbookings/legal";
import { getServerSession } from "@/lib/auth";

type Context = { params: Promise<{ version: string; format: string }> };

/** <version address>.md and .json; next.config.ts sends them here. Sign-in first, whatever is asked for. */
export async function GET(_request: Request, { params }: Context) {
  const { version, format } = await params;
  if (!(await getServerSession())) return signInFirst(`${hostAgreementVersionPath(version)}.${format}`);
  if (legalSource("host-agreement") !== "db") return noLegalFile();
  return legalFile(getPool(), { document: "host-agreement", locale: "en", version, format, visibility: "private" });
}
