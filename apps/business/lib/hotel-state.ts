import { queryOne as dbQueryOne } from "@openbookings/db";

type QueryOne = <T>(text: string, values?: unknown[]) => Promise<T | null>;

/** What the sidebar says about the current hotel. */
export type HotelState = {
  /** properties.is_active: guests can find and book it. */
  live: boolean;
};

/**
 * The current hotel's state for the sidebar ("Not live" under its name). The
 * hotel is the one getCurrentProperty resolved against the user's access, so
 * its id is not request input. No hotel reads as live: nothing to flag.
 */
export async function loadHotelState(
  current: { propertyId: string; organizationId: string } | null,
  queryOne: QueryOne = dbQueryOne,
): Promise<HotelState> {
  if (!current) return { live: true };
  const row = await queryOne<{ live: boolean }>(`SELECT p.is_active AS live FROM properties p WHERE p.id = $1`, [
    current.propertyId,
  ]);
  return { live: row?.live ?? true };
}
