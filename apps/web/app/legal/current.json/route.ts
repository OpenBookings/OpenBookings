import { getPool } from "@openbookings/db";
import { legalSource, legalStatus } from "@openbookings/legal";

export const dynamic = "force-dynamic";

/** The guest texts that are read from the database: what is in force and what is coming. */
export function GET() {
  return legalStatus(
    getPool(),
    (["terms", "privacy"] as const).filter((document) => legalSource(document) === "db"),
  );
}
