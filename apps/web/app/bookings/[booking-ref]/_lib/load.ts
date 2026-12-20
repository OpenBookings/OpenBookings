import { query } from '@openbookings/db';
import { bookingReferenceMatchSql, parseBookingReference } from '@openbookings/db/booking-reference';
import { toGuestBooking, type GuestBooking, type GuestBookingRow } from './shape';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The booking, only if it belongs to `userId`. Anyone else gets null — the
 * same answer as for a booking that does not exist, so a stranger learns
 * nothing from guessing ids. Pending rows are unpaid checkout intents, not
 * bookings, and are not shown.
 */
const GUEST_BOOKING_SQL = `
  SELECT
    b.id AS booking_id,
    b.status,
    b.check_in_date::text AS check_in_date,
    b.check_out_date::text AS check_out_date,
    p.name AS property_name,
    p.city,
    p.timezone,
    to_char(p.check_in_time, 'HH24:MI') AS check_in_time,
    to_char(p.check_in_until, 'HH24:MI') AS check_in_until,
    to_char(p.check_out_time, 'HH24:MI') AS check_out_time,
    b.confirmed_at,
    COALESCE((SELECT SUM(rf.amount_cents) FROM refunds rf
              WHERE rf.booking_id = b.id AND rf.status <> 'failed'), 0)::bigint AS refunded_cents,
    COALESCE((
      SELECT json_agg(json_build_object(
        'reservation_id', r.id,
        'room_name', rm.name,
        'cancellation_tier', r.cancellation_tier,
        'check_in_at', r.check_in_at,
        'full_refund_until', r.full_refund_until,
        'policy_version', r.policy_version,
        'nights', r.nights,
        'cancelled_at', r.cancelled_at,
        'infants', r.infants,
        'cots', r.cots,
        'extra_beds', r.extra_beds,
        -- Cents: cots and extra beds, owed at the hotel, never charged online.
        'pay_at_property_cents', r.pay_at_property_cents
      ) ORDER BY r.created_at, r.id)
      FROM reservations r JOIN rooms rm ON rm.id = r.room_id
      WHERE r.booking_id = b.id
    ), '[]'::json) AS rooms
  FROM bookings b
  JOIN properties p ON p.id = b.hotel_id
  WHERE b.id = $1::uuid AND b.user_id = $2 AND b.status <> 'pending'
`;

export async function loadGuestBooking(
  bookingId: string,
  userId: string,
  run: (sql: string, values: unknown[]) => Promise<GuestBookingRow[]> = query,
  now: Date = new Date(),
): Promise<GuestBooking | null> {
  if (!UUID.test(bookingId)) return null;
  const [row] = await run(GUEST_BOOKING_SQL, [bookingId, userId]);
  return row ? toGuestBooking(row, now) : null;
}

/**
 * What the `/bookings/[booking-ref]` segment holds: the booking id the page
 * links to, a reference as the guest sees it (`OB-5EED-4001`, `5eed4001`, an
 * id typed in capitals or without dashes) to look up and redirect, or
 * nothing that can be a booking.
 */
export type BookingPath = { kind: 'id'; id: string } | { kind: 'reference'; reference: string } | { kind: 'invalid' };

export function readBookingPath(segment: string): BookingPath {
  let raw = segment;
  try {
    raw = decodeURIComponent(segment);
  } catch {
    // A stray % that isn't an escape: read the segment as it is.
  }
  if (UUID.test(raw) && raw === raw.toLowerCase()) return { kind: 'id', id: raw };
  const reference = parseBookingReference(raw);
  return reference ? { kind: 'reference', reference } : { kind: 'invalid' };
}

/** The same ownership rule as GUEST_BOOKING_SQL: the guest's own, never a pending intent. */
const GUEST_BOOKING_ID_SQL = `
  SELECT b.id FROM bookings b
  WHERE ${bookingReferenceMatchSql('b.id', '$1')} AND b.user_id = $2 AND b.status <> 'pending'
`;

/**
 * The id of the booking a reference names, only if it belongs to `userId`;
 * null otherwise, the same answer as for a reference that does not exist.
 * `reference` is parseBookingReference's output (8 hex characters or a full id).
 */
export async function findGuestBookingId(
  reference: string,
  userId: string,
  run: (sql: string, values: unknown[]) => Promise<{ id: string }[]> = query,
): Promise<string | null> {
  const [row] = await run(GUEST_BOOKING_ID_SQL, [reference, userId]);
  return row?.id ?? null;
}
