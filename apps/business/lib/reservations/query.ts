import { isTestingMode } from "@openbookings/mode";
import { currentPropertySql, getPropertyScopedDb, type SessionLike } from "@openbookings/authz";
import { bookingReferenceMatchSql, parseBookingReference } from "@openbookings/db/booking-reference";
import { guestNameSql } from "@openbookings/db/deleted-users";
import { parseReferencePrefix } from "./reference-prefix";

export { parseReferencePrefix };
import { toHostReservation, type HostReservation, type HostReservationRow } from "./shape";
import { actionsForViewer, viewerCanChooseRoomRefund, viewerCanRetryRefunds } from "./permissions";

/** Bookings that ended more than this many days ago drop off the list. */
const PAST_DAYS = 30;

/**
 * The columns the screens need for each paid booking at the current hotel,
 * and the clause that scopes them. Pending rows are checkout intents, not
 * bookings, and are left out. Each query below adds its own filter, order
 * and limit.
 *
 * `$1` is the host, `$2` the current hotel (getPropertyScopedDb binds both);
 * a query's own values start at `$3`.
 */
const hostBookingsSql = (testing: boolean, counted = false) => `
  SELECT${counted ? `
    -- How many match in all, before the LIMIT, so the page can offer more.
    COUNT(*) OVER ()::int AS total_count,` : ""}
    b.id AS booking_id,
    b.status,
    b.check_in_date::text AS check_in_date,
    b.check_out_date::text AS check_out_date,
    ${guestNameSql("u")} AS guest_name,
    -- No guest contact details here: they are behind break-the-glass
    -- (./break-glass.ts), fetched per booking and logged.
    COALESCE((SELECT SUM(r.adults + r.children) FROM reservations r WHERE r.booking_id = b.id), 0)::int AS guests,
    -- The places still taken: a cancelled room's guests are not coming (the overview's in-house count).
    COALESCE((SELECT SUM(r.adults + r.children) FROM reservations r
              WHERE r.booking_id = b.id AND r.cancelled_at IS NULL), 0)::int AS active_guests,
    COALESCE((SELECT SUM(r.adults) FROM reservations r WHERE r.booking_id = b.id), 0)::int AS adults,
    COALESCE((SELECT SUM(r.children) FROM reservations r WHERE r.booking_id = b.id), 0)::int AS children,
    -- Infants take no place; cots and extra beds are paid at the hotel (0042).
    COALESCE((SELECT SUM(r.infants) FROM reservations r WHERE r.booking_id = b.id), 0)::int AS infants,
    COALESCE((SELECT SUM(r.cots) FROM reservations r WHERE r.booking_id = b.id), 0)::int AS cots,
    COALESCE((SELECT SUM(r.extra_beds) FROM reservations r WHERE r.booking_id = b.id), 0)::int AS extra_beds,
    -- Money in cents throughout (0058). bigint sums come back as text, hence ::float8.
    COALESCE((SELECT SUM(r.pay_at_property_cents) FROM reservations r
              WHERE r.booking_id = b.id AND r.cancelled_at IS NULL), 0)::float8 AS pay_at_property_cents,
    b.total_cents::float8 AS total_cents,
    -- The viewer's role at this booking's property, so the list offers only
    -- the actions they may take (the server actions re-check every one). A
    -- pre-org property is readable only by its owner_user_id, who is its owner.
    CASE WHEN p.organization_id IS NULL THEN 'owner' ELSE (
      SELECT vm.role FROM "member" vm
      WHERE vm."organizationId" = p.organization_id AND vm."userId" = $1
    ) END AS viewer_role,
    EXISTS (
      SELECT 1 FROM "member" vm
      JOIN property_access vpa ON vpa.member_id = vm.id AND vpa.property_id = p.id
      WHERE vm."organizationId" = p.organization_id AND vm."userId" = $1
    ) AS viewer_has_access,
    p.timezone,
    to_char(p.check_in_time, 'HH24:MI') AS check_in_time,
    to_char(p.check_in_until, 'HH24:MI') AS check_in_until,
    to_char(p.check_out_time, 'HH24:MI') AS check_out_time,
    b.departed_early_on::text AS departed_early_on,
    b.confirmed_at,
    COALESCE((SELECT SUM(rf.amount_cents) FROM refunds rf
              WHERE rf.booking_id = b.id AND rf.status <> 'failed'), 0)::float8 AS refunded_cents,
    -- For what is left to refund: every row, failed ones too, as loadBookingState counts them.
    COALESCE((SELECT SUM(rf.accommodation_cents) FROM refunds rf WHERE rf.booking_id = b.id), 0)::float8 AS taken_room_price_cents,
    COALESCE((SELECT SUM(rf.tourist_tax_cents) FROM refunds rf WHERE rf.booking_id = b.id), 0)::float8 AS taken_tourist_tax_cents,
    (SELECT COUNT(*) FROM refunds rf
     WHERE rf.booking_id = b.id AND rf.status IN ('pending', 'failed'))::int AS unsettled_refunds,
    -- Money the host refunded in their own Stripe, or lost in a dispute (0053).
    -- Its split shows once the host has explained it to OpenBookings.
    COALESCE((
      SELECT json_agg(json_build_object(
        'source', rf.source,
        'amount_cents', rf.amount_cents,
        'at', rf.created_at,
        'room_price_cents', CASE WHEN rf.split_explained_at IS NOT NULL THEN rf.accommodation_cents END,
        'tourist_tax_cents', CASE WHEN rf.split_explained_at IS NOT NULL THEN rf.tourist_tax_cents END
      ) ORDER BY rf.created_at, rf.id)
      FROM refunds rf WHERE rf.booking_id = b.id AND rf.source <> 'openbookings' AND rf.status = 'succeeded'
    ), '[]'::json) AS outside_refunds,
    COALESCE((
      SELECT json_agg(json_build_object(
        'reservation_id', r.id,
        'room_name', rm.name,
        'cancellation_tier', r.cancellation_tier,
        'check_in_at', r.check_in_at,
        'full_refund_until', r.full_refund_until,
        'policy_version', r.policy_version,
        'nights', r.nights,
        'cancelled_at', r.cancelled_at
      ) ORDER BY r.created_at, r.id)
      FROM reservations r JOIN rooms rm ON rm.id = r.room_id
      WHERE r.booking_id = b.id
    ), '[]'::json) AS rooms
  FROM bookings b
  JOIN properties p ON p.id = b.hotel_id
  LEFT JOIN "user" u ON u.id = b.user_id
  WHERE ${currentPropertySql(testing)}
    AND b.status <> 'pending'
`;

/** Every paid booking at the current hotel, from a month ago onwards (the overview). */
const hostReservationsSql = (testing: boolean = isTestingMode()) => `
  ${hostBookingsSql(testing)}
    AND b.check_out_date >= CURRENT_DATE - ${PAST_DAYS}
  ORDER BY b.check_in_date, b.created_at
`;

/** The current hotel's bookings; none without a current hotel. `db` is a seam for the DB-backed tests. */
export async function loadHostReservations(
  session: SessionLike,
  propertyId: string | null,
  db?: Pick<ReturnType<typeof getPropertyScopedDb>, "query">,
  now: Date = new Date(),
  testing: boolean = isTestingMode(),
): Promise<HostReservation[]> {
  if (!propertyId) return [];
  const host = db ?? getPropertyScopedDb(session, propertyId);
  return forViewer(await host.query<ViewerRow>(hostReservationsSql(testing)), now);
}

type ViewerRow = HostReservationRow & { viewer_role: string | null; viewer_has_access: boolean };
type ScopedDb = Pick<ReturnType<typeof getPropertyScopedDb>, "query">;

/** Each booking with only the actions this viewer may take. */
function forViewer(rows: ViewerRow[], now: Date): HostReservation[] {
  return rows.map((row) => {
    const reservation = toHostReservation(row, now);
    const viewer = { role: row.viewer_role, hasPropertyAccess: row.viewer_has_access === true };
    return {
      ...reservation,
      actions: actionsForViewer(reservation.actions, viewer),
      canRetryRefunds: viewerCanRetryRefunds(viewer),
      canChooseRoomRefund: viewerCanChooseRoomRefund(viewer),
    };
  });
}

/** How many rows the Reservations page shows at a time, and how far "Show more" may go. */
export const RESERVATIONS_PAGE_SIZE = 12;
export const RESERVATIONS_MAX_SHOWN = 240;

/** One page of a list, and how many there are in all. */
export type ReservationsPage = { reservations: HostReservation[]; total: number };

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return RESERVATIONS_PAGE_SIZE;
  return Math.min(Math.max(Math.trunc(limit), 1), RESERVATIONS_MAX_SHOWN);
}

async function page(host: ScopedDb, sql: string, values: unknown[], now: Date): Promise<ReservationsPage> {
  const rows = await host.query<ViewerRow & { total_count: number }>(sql, values);
  return { reservations: forViewer(rows, now), total: rows[0]?.total_count ?? 0 };
}

/**
 * The bookings that aren't over yet, by check-in: guests staying now, those
 * arriving today and everyone after. A booking checking out today still
 * counts, and so does a guest who left early, until the day they left;
 * cancelled ones and no-shows don't. "Today" is the hotel's own day.
 * `total` is how many there are in all, so the page can offer more.
 */
export async function loadUpcomingReservations(
  session: SessionLike,
  propertyId: string | null,
  limit: number = RESERVATIONS_PAGE_SIZE,
  db?: ScopedDb,
  now: Date = new Date(),
  testing: boolean = isTestingMode(),
): Promise<ReservationsPage> {
  if (!propertyId) return { reservations: [], total: 0 };
  const host = db ?? getPropertyScopedDb(session, propertyId);
  const sql = `${hostBookingsSql(testing, true)}
    AND b.status NOT IN ('cancelled', 'no_show')
    -- The day the guest leaves: the booked check-out, or the morning after
    -- the last night stayed when they left early (the overview's leavesOn).
    AND LEAST(b.check_out_date, COALESCE(b.departed_early_on + 1, b.check_out_date))
        >= (now() AT TIME ZONE p.timezone)::date
  ORDER BY b.check_in_date, b.created_at, b.id
  LIMIT $3
`;
  return page(host, sql, [clampLimit(limit)], now);
}

/** `%`, `_` and `\` are LIKE wildcards; a guest name is matched as typed. */
function likePattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The shortest search the page runs; one letter matches half the guest book. */
export const MIN_SEARCH_LENGTH = 2;

/**
 * Bookings at the current hotel, past and future, found by a booking
 * reference (OB-58AF-27D1, ob 58af27d1, the full ID) or by the guest's name.
 * Each word typed must appear in the name, so "emma" and "emma jansen" both
 * find Emma Jansen. Newest stay first; cancelled stays and no-shows included.
 */
export async function searchHostReservations(
  session: SessionLike,
  propertyId: string | null,
  search: string,
  limit: number = RESERVATIONS_PAGE_SIZE,
  db?: ScopedDb,
  now: Date = new Date(),
  testing: boolean = isTestingMode(),
): Promise<ReservationsPage> {
  const text = search.trim();
  if (!propertyId || text.length < MIN_SEARCH_LENGTH) return { reservations: [], total: 0 };
  const host = db ?? getPropertyScopedDb(session, propertyId);
  const base = hostBookingsSql(testing, true);
  const order = `
  ORDER BY b.check_in_date DESC, b.created_at DESC, b.id
  LIMIT $4
`;
  // The text is capped at 100 characters by the page, so the words stay few.
  const words = text.split(/\s+/).filter(Boolean).map(likePattern);
  // Some names also read as a reference ("Adelaide" is ade1a1de), so a
  // reference never stops the name search: either may match.
  const reference = parseBookingReference(text);
  if (reference) {
    return page(
      host,
      `${base} AND (u.name ILIKE ALL($3::text[]) OR ${bookingReferenceMatchSql("b.id", "$5")})${order}`,
      [words, clampLimit(limit), reference],
      now,
    );
  }
  return page(host, `${base} AND u.name ILIKE ALL($3::text[])${order}`, [words, clampLimit(limit)], now);
}

/**
 * Bookings at the current hotel whose reference starts with what was typed
 * (⌘K). References only: a name finds nothing here; the Reservations page
 * searches names. Newest stay first.
 */
export async function findReservationsByReference(
  session: SessionLike,
  propertyId: string | null,
  raw: string,
  limit = 5,
  db?: ScopedDb,
  now: Date = new Date(),
  testing: boolean = isTestingMode(),
): Promise<HostReservation[]> {
  const prefix = parseReferencePrefix(raw);
  if (!propertyId || !prefix) return [];
  const host = db ?? getPropertyScopedDb(session, propertyId);
  const match = prefix.length > 8 ? bookingReferenceMatchSql("b.id", "$3") : "starts_with(b.id::text, $3)";
  const rows = await host.query<ViewerRow>(
    `${hostBookingsSql(testing)} AND ${match}
  ORDER BY b.check_in_date DESC, b.created_at DESC, b.id
  LIMIT $4`,
    [prefix, Math.min(Math.max(Math.trunc(limit), 1), 20)],
  );
  return forViewer(rows, now);
}

/**
 * One booking at the current hotel by its ID, for the panel when the booking
 * isn't on the list in view (an older stay opened from ⌘K or a link). Null
 * when it isn't this hotel's, or isn't there.
 */
export async function loadHostReservation(
  session: SessionLike,
  propertyId: string | null,
  bookingId: string,
  db?: ScopedDb,
  now: Date = new Date(),
  testing: boolean = isTestingMode(),
): Promise<HostReservation | null> {
  if (!propertyId || !UUID_RE.test(bookingId)) return null;
  const host = db ?? getPropertyScopedDb(session, propertyId);
  const rows = await host.query<ViewerRow>(`${hostBookingsSql(testing)} AND b.id = $3::uuid`, [bookingId]);
  return forViewer(rows, now)[0] ?? null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The current hotel's timezone, so "today" on the overview is the hotel's
 * day rather than the server's. Null without a current hotel the viewer may read.
 */
export async function loadPropertyTimezone(
  session: SessionLike,
  propertyId: string | null,
  db?: Pick<ReturnType<typeof getPropertyScopedDb>, "query">,
  testing: boolean = isTestingMode(),
): Promise<string | null> {
  if (!propertyId) return null;
  const host = db ?? getPropertyScopedDb(session, propertyId);
  const rows = await host.query<{ timezone: string }>(
    `SELECT p.timezone FROM properties p WHERE ${currentPropertySql(testing)}`,
  );
  return rows[0]?.timezone ?? null;
}
