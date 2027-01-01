import { propertyReadAccessSql } from "@openbookings/authz";
import { parseBookingReference } from "@openbookings/db/booking-reference";
import { guestNameSql } from "@openbookings/db/deleted-users";
import { BOOKING_CENTS_COLUMNS, query, ROOM_CENTS_JSON, ROOM_POLICY_JSON, type SupportRoomPolicy } from "@openbookings/db";

/**
 * Booking lookups for host tickets. Every query is scoped in SQL to the
 * properties the host user can read (owner, org-wide role, or a
 * property_access row), so an out-of-scope booking and a missing one return
 * the same thing: nothing.
 *
 * Kept apart from the guest lookups in @openbookings/db (support.ts): a guest
 * reaches bookings by their own email, a host by the properties they run.
 * Neither path can call the other's queries.
 */

type HostBookingRoom = {
  room_name: string;
  rate_plan_name: string;
} & SupportRoomPolicy & {
  adults: number;
  children: number;
  total_nights: number;
  stay_total_cents: number;
  pay_at_property_cents: number;
};

export type HostBooking = {
  booking_id: string;
  status: string;
  check_in_date: string;
  check_out_date: string;
  /** Money in cents, as stored; see BOOKING_CENTS_COLUMNS. */
  total_cents: number;
  rooms_total_cents: number | null;
  tourist_tax_cents: number | null;
  /** OpenBookings' commission on this booking, in cents. */
  commission_cents: number;
  currency: string;
  stripe_payment_intent_id: string | null;
  /** For the payment lookup only; never shown to the model. */
  stripe_account_id: string | null;
  cancellation_reason: string | null;
  cancelled_at: string | null;
  created_at: string;
  guest_name: string | null;
  property_name: string;
  timezone: string;
  confirmed_at: string | null;
  /** The legal texts it was made under (0087); null on older bookings. */
  terms_version: string | null;
  host_agreement_version: string | null;
  /** For what can still be done with the booking (./actions). Times are HH:MM. */
  departed_early_on: string | null;
  check_in_time: string | null;
  check_out_time: string | null;
  check_in_until: string | null;
  /** Refunds so far, in cents, as the Reservations page counts them: without failed ones. */
  refunded_cents: number;
  /** Refunds that failed or haven't gone through yet: the page then offers a retry. */
  unsettled_refunds: number;
  rooms: HostBookingRoom[];
};

const SELECT = `
  SELECT
    b.id::text AS booking_id,
    b.status::text AS status,
    b.check_in_date::text AS check_in_date,
    b.check_out_date::text AS check_out_date,
    ${BOOKING_CENTS_COLUMNS},
    b.commission_cents::int AS commission_cents,
    b.currency,
    b.stripe_payment_intent_id,
    p.stripe_account_id,
    b.cancellation_reason,
    b.cancelled_at::text AS cancelled_at,
    b.created_at::text AS created_at,
    ${guestNameSql("u")} AS guest_name,
    p.name AS property_name,
    p.timezone,
    b.confirmed_at::text AS confirmed_at,
    b.terms_version,
    b.host_agreement_version,
    b.departed_early_on::text AS departed_early_on,
    to_char(p.check_in_time, 'HH24:MI') AS check_in_time,
    to_char(p.check_out_time, 'HH24:MI') AS check_out_time,
    to_char(p.check_in_until, 'HH24:MI') AS check_in_until,
    COALESCE((SELECT SUM(rf.amount_cents) FROM refunds rf WHERE rf.booking_id = b.id AND rf.status <> 'failed'), 0)::int AS refunded_cents,
    (SELECT COUNT(*) FROM refunds rf WHERE rf.booking_id = b.id AND rf.status IN ('pending', 'failed'))::int AS unsettled_refunds,
    COALESCE(
      (
        SELECT json_agg(json_build_object(
          'room_name', rm.name,
          'rate_plan_name', rp.name,
          ${ROOM_POLICY_JSON},
          'adults', r.adults,
          'children', r.children,
          'total_nights', r.total_nights,
          ${ROOM_CENTS_JSON}
        ) ORDER BY rm.name)
        FROM reservations r
        JOIN rooms rm ON rm.id = r.room_id
        JOIN rate_plans rp ON rp.id = r.rate_plan_id
        WHERE r.booking_id = b.id
      ),
      '[]'::json
    ) AS rooms
  FROM bookings b
  JOIN properties p ON p.id = b.hotel_id
  LEFT JOIN "user" u ON u.id = b.user_id
`;

/**
 * A booking reference as hosts write it: `OB-B7B0-2A1C`, the old `#b7b02a1c`,
 * or the full UUID. Returns the lowercase 8-character prefix or full UUID, or
 * null when it can't be a booking reference.
 */
export function normalizeBookingReference(raw: string): string | null {
  return parseBookingReference(raw);
}

/** Bookings one listing returns at most. */
export const HOST_BOOKINGS_LIMIT = 5;

export type HostBookingMatch =
  | { kind: "found"; booking: HostBooking }
  | { kind: "none" }
  | { kind: "ambiguous" };

/** Find one of the host's bookings by reference (full or short). */
export async function findHostBooking(
  userId: string,
  organizationId: string | null,
  reference: string,
): Promise<HostBookingMatch> {
  const ref = normalizeBookingReference(reference);
  if (!ref || !userId || !organizationId) return { kind: "none" };
  const rows = await query<HostBooking>(
    `${SELECT}
     WHERE b.id::text LIKE $2 || '%' AND ${propertyReadAccessSql("$1")} AND p.organization_id = $3
     ORDER BY b.created_at DESC
     LIMIT 2`,
    [userId, ref, organizationId],
  );
  if (rows.length === 0) return { kind: "none" };
  if (rows.length > 1) return { kind: "ambiguous" };
  return { kind: "found", booking: rows[0]! };
}

/** Each word must appear in the name, taken literally: `%` and `_` are no wildcards. */
function likePattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, "\\$&")}%`;
}

/**
 * The host's most recent bookings across the properties they can read, inside
 * the ticket's organization only (a host in two orgs never sees both at once).
 * Optionally only those whose guest's name has every word of `guestName`, or
 * whose stay includes `stayDate` (YYYY-MM-DD, arrival and departure day too).
 */
export async function listHostBookings(
  userId: string,
  organizationId: string | null,
  filter: { guestName?: string; stayDate?: string } = {},
  limit = HOST_BOOKINGS_LIMIT,
): Promise<HostBooking[]> {
  if (!userId || !organizationId) return [];
  const values: unknown[] = [userId, limit, organizationId];
  let where = "";
  if (filter.guestName) {
    values.push(filter.guestName.split(/\s+/).filter(Boolean).map(likePattern));
    where += ` AND u.name ILIKE ALL($${values.length}::text[])`;
  }
  if (filter.stayDate) {
    values.push(filter.stayDate);
    where += ` AND $${values.length}::date BETWEEN b.check_in_date AND b.check_out_date`;
  }
  return query<HostBooking>(
    `${SELECT}
     WHERE ${propertyReadAccessSql("$1")} AND p.organization_id = $3${where}
     ORDER BY b.created_at DESC
     LIMIT $2`,
    values,
  );
}
