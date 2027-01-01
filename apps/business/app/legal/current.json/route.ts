import { getPool } from "@openbookings/db";
import { legalSource, legalStatus } from "@openbookings/legal";

export const dynamic = "force-dynamic";

/** The host texts that are read from the database: what is in force and what is coming. Public, so CI can read it. */
export function GET() {
  return legalStatus(
    getPool(),
    (["host-agreement", "host-privacy"] as const).filter((document) => legalSource(document) === "db"),
  );
}
