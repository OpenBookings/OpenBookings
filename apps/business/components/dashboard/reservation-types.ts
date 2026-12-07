/**
 * What the reservations list, table and tabs show for one booking. Real
 * bookings (lib/reservations) and the dashboard's remaining mock data both
 * fit this shape.
 */
export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "checked_in"
  | "checked_out"
  | "cancelled"
  | "no_show";

export type ReservationSummary = {
  id: string;
  /** Short reference shown to hosts and guests, e.g. "B0000000". */
  reference: string;
  guestName: string;
  roomName: string;
  checkInDate: string;
  checkOutDate: string;
  /** Adults and children; infants take no place. */
  guests: number;
  status: ReservationStatus;
  /** What the guest paid, in cents. */
  totalCents: number;
  /** "1 cot · 1 extra bed" for housekeeping; absent or null when none. */
  extrasLabel?: string | null;
  /** Collected at the hotel for cots and extra beds in cents, outside `totalCents`. */
  atHotelCents?: number;
  /**
   * The last night stayed, when the guest left before `checkOutDate`. The
   * booking stays `checked_in`; they leave the morning after this night.
   */
  departedEarlyOn?: string | null;
};

export type ReservationBuckets<T extends ReservationSummary = ReservationSummary> = {
  upcoming: T[];
  checkIns: T[];
  checkOuts: T[];
  inHouse: T[];
};

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Cancelled bookings and no-shows are not arriving, leaving or staying. */
export function bucketReservations<T extends ReservationSummary>(
  reservations: T[],
  today: string = isoDate(new Date()),
): ReservationBuckets<T> {
  const live = reservations.filter((r) => r.status !== "cancelled" && r.status !== "no_show");
  return {
    upcoming: live.filter((r) => r.checkInDate > today),
    checkIns: live.filter((r) => r.checkInDate === today),
    checkOuts: live.filter((r) => leavesOn(r) === today),
    // An early departure keeps the booking checked in, but the guest has gone.
    inHouse: live.filter((r) => r.status === "checked_in" && !(r.departedEarlyOn && leavesOn(r) <= today)),
  };
}

/** The day the guest leaves: the morning after the last night stayed, or the booked check-out. */
function leavesOn(r: ReservationSummary): string {
  if (!r.departedEarlyOn) return r.checkOutDate;
  const day = new Date(`${r.departedEarlyOn}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  const next = isoDate(day);
  return next < r.checkOutDate ? next : r.checkOutDate;
}

/** How far ahead the overview's "Upcoming" figure looks. */
export const UPCOMING_WINDOW_DAYS = 30;

/**
 * Upcoming bookings that check in within `days` days of today, today itself
 * excluded (those are the day's check-ins). Dates are ISO days, compared as
 * strings, on the same UTC "today" the buckets are cut on.
 */
export function arrivingWithin<T extends ReservationSummary>(
  upcoming: T[],
  days: number = UPCOMING_WINDOW_DAYS,
  today: string = isoDate(new Date()),
): T[] {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const last = isoDate(end);
  return upcoming.filter((r) => r.checkInDate > today && r.checkInDate <= last);
}
