import { queryOne as dbQueryOne } from "@openbookings/db";

type QueryOne = <T>(text: string, values?: unknown[]) => Promise<T | null>;

/** What the sidebar says about the current hotel. */
export type HotelState = {
  /** properties.is_active: guests can find and book it. */
  live: boolean;
  /**
   * The hotel's organisation has had a booking (confirmed or cancelled; not a
   * checkout that never got paid). Until then Reservations, Reviews and
   * Analytics are greyed (decision 22).
   */
  hasBookings: boolean;
};

/**
 * The current hotel's state for the sidebar ("Not live" under its name). The
 * hotel is the one getCurrentProperty resolved against the user's access, so
 * its id is not request input. No hotel reads as live and booked: nothing to
 * flag.
 */
export async function loadHotelState(
  current: { propertyId: string; organizationId: string } | null,
  queryOne: QueryOne = dbQueryOne,
): Promise<HotelState> {
  if (!current) return { live: true, hasBookings: true };
  const row = await queryOne<{ live: boolean; has_bookings: boolean }>(
    `SELECT p.is_active AS live,
            EXISTS (
              SELECT 1 FROM bookings b
                JOIN properties op ON op.id = b.hotel_id
               WHERE op.organization_id = p.organization_id AND b.status <> 'pending'
            ) AS has_bookings
       FROM properties p
      WHERE p.id = $1 AND p.organization_id = $2`,
    [current.propertyId, current.organizationId],
  );
  return { live: row?.live ?? true, hasBookings: row?.has_bookings ?? true };
}
