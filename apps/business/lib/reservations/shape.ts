import {
  allowedActions,
  checkInClosesAt,
  hostNoShowDeadline,
  describePolicy,
  keepsUnstayedTax,
  localTimeToUtc,
  policyRuleLines,
  refundCancelsBooking,
  POLICY_VERSION,
  TIER_LABELS,
  type BookingAction,
  type BookingStatus,
  type CancellationTier,
  type NightValue,
} from "@openbookings/pricing";
import { refundLeft, roomPaidParts, type RefundParts } from "@openbookings/db/booking-lifecycle";
import { bookingReference } from "@openbookings/db/booking-reference";
import { buildHostTimeline, rulesKnown, type HostTimeline } from "./timeline";
import type { ReservationStatus, ReservationSummary } from "@/components/dashboard/reservation-types";

const regionNames = new Intl.DisplayNames(["en-GB"], { type: "region" });

/** The guest's contact details as the guest_profile row stores them (0028). */
export type GuestContactRow = {
  guest_phone: string | null;
  guest_address: {
    line1: string;
    line2: string | null;
    postal_code: string;
    city: string;
    country: string;
  } | null;
};

/**
 * Contact details the guest chose to share. Not part of HostReservation on
 * purpose: they leave the server only when a member breaks the glass on one
 * booking (./break-glass.ts), and that is logged.
 */
export type GuestContact = {
  phone: string | null;
  /** Display lines, country spelled out. */
  address: string[] | null;
};

export function toGuestContact(row: GuestContactRow): GuestContact {
  return { phone: row.guest_phone, address: addressLines(row.guest_address) };
}

function addressLines(address: GuestContactRow["guest_address"]): string[] | null {
  if (!address) return null;
  const country = address.country.trim();
  return [
    address.line1,
    address.line2,
    `${address.postal_code} ${address.city}`,
    regionNames.of(country) ?? country,
  ].filter((line): line is string => !!line);
}

/** One row of the host reservations query (query.ts). Timestamps arrive as ISO text. */
export type HostReservationRow = {
  booking_id: string;
  status: BookingStatus;
  check_in_date: string;
  check_out_date: string;
  guest_name: string | null;
  /** Adults and children: the places taken. */
  guests: number;
  /** `guests` without the rooms cancelled since booking. */
  active_guests: number;
  adults: number;
  children: number;
  /** Under 2: no place, no fee (0042). */
  infants: number;
  cots: number;
  extra_beds: number;
  /** What the guest owes the hotel for cots and extra beds in cents, fixed at booking (0042). Not in total_cents. */
  pay_at_property_cents: number;
  total_cents: number;
  timezone: string;
  check_in_time: string | null;
  check_in_until: string | null;
  check_out_time: string | null;
  departed_early_on: string | null;
  confirmed_at: string | null;
  /** Refunded so far on the booking (rows that did not fail), cents. */
  refunded_cents: number;
  /**
   * Every refund row per part, failed ones included until they are retried:
   * the server caps a new refund by these, so what is left has to as well.
   */
  taken_room_price_cents: number;
  taken_tourist_tax_cents: number;
  /** Refund rows still pending or failed: money the guest is owed but hasn't had. */
  unsettled_refunds: number;
  /**
   * Refunds the host made in their own Stripe Dashboard and lost disputes
   * (0053), also in `refunded_cents`. `room_price_cents` and `tourist_tax_cents`
   * are null until the host's split is entered.
   */
  outside_refunds?: {
    source: "stripe_dashboard" | "dispute";
    amount_cents: number;
    at: string;
    room_price_cents: number | null;
    tourist_tax_cents: number | null;
  }[];
  rooms: {
    reservation_id: string;
    room_name: string;
    cancellation_tier: CancellationTier | null;
    check_in_at: string | null;
    full_refund_until: string | null;
    /** The Annex B version the room was booked under. Left out = the current one. */
    policy_version?: string | null;
    nights: NightValue[];
    cancelled_at: string | null;
  }[];
};

/** The version a room was booked under: a snapshot without one predates versions. */
const policyVersionOf = (r: HostReservationRow["rooms"][number]) =>
  r.policy_version === undefined ? POLICY_VERSION : r.policy_version;

type HostReservationRoom = {
  reservationId: string;
  roomName: string;
  tierLabel: string;
  policyLines: string[];
  cancelledAt: string | null;
  /** What the guest paid for this room in cents, tourist tax included. */
  paidCents: number;
  /** The tourist tax in `paidCents`. */
  touristTaxCents: number;
  /** Nights of the stay, for picking the last night stayed. */
  nights: string[];
};

/** Money that left outside OpenBookings: a refund in the host's own Stripe, or a lost dispute. */
export type OutsideRefund = {
  kind: "refund" | "dispute";
  amountCents: number;
  /** ISO instant: when Stripe made the refund, or the dispute was lost. */
  at: string;
  /** Null until the host has told OpenBookings what it was for. Cents. */
  split: { roomPriceCents: number; touristTaxCents: number } | null;
};

export type HostReservation = ReservationSummary & {
  /** "2 adults, 1 child, 1 infant". */
  partyLabel: string;
  /** "1 cot · 1 extra bed", or null when none were booked. */
  extrasLabel: string | null;
  /** Collected at the hotel for cots and extra beds, cents; never part of what was paid online. */
  atHotelCents: number;
  timezone: string;
  /** The property's check-in and check-out times ("15:00"), when it states them. */
  checkInTime: string | null;
  checkOutTime: string | null;
  /** What applies right now, then the milestones (booked, deadlines, check-in, check-out). */
  timeline: HostTimeline;
  /** Everything refunded so far in cents, outside refunds included. */
  refundedCents: number;
  /** What the hotel can still refund. */
  refundLeft: RefundParts;
  /** The part of `refundedCents` that left outside OpenBookings, one line each. */
  outsideRefunds: OutsideRefund[];
  refundIssue: boolean;
  departedEarlyOn: string | null;
  /** Adults and children in the rooms not cancelled: who is actually staying. */
  activeGuests: number;
  rooms: HostReservationRoom[];
  actions: BookingAction[];
  /** Refunding it now means cancelling it. */
  refundCancels: boolean;
  /** Whether the viewer may retry a refund that didn't go through. */
  canRetryRefunds: boolean;
  /** Whether the viewer may choose how much room price to refund when a guest leaves early. */
  canChooseRoomRefund: boolean;
  /** What a no-show means for this booking's money, in the words of the rules it was booked under. */
  noShowLine: string;
};

const DISPLAY_STATUS: Record<BookingStatus, ReservationStatus> = {
  pending: "pending",
  confirmed: "confirmed",
  checked_in: "checked_in",
  completed: "checked_out",
  cancelled: "cancelled",
  no_show: "no_show",
};

/**
 * The status the host reads. Nothing moves a booking to `completed`, so a
 * confirmed or checked-in stay reads as checked out once its check-out has
 * passed in the property's zone: the property's check-out time on the
 * check-out date, the same moment the reservation's timeline (./timeline.ts)
 * calls the stay over. Cancelled and no-show keep their own status.
 */
export function displayStatus(
  row: Pick<HostReservationRow, "status" | "check_out_date" | "check_out_time" | "timezone">,
  now: Date,
): ReservationStatus {
  if (row.status === "confirmed" || row.status === "checked_in") {
    const checkOut = localTimeToUtc(row.check_out_date, row.check_out_time ?? "11:00", row.timezone);
    if (now.getTime() >= checkOut.getTime()) return "checked_out";
  }
  return DISPLAY_STATUS[row.status];
}

const date = (v: string | null) => (v === null ? null : new Date(v));

export function toHostReservation(row: HostReservationRow, now: Date): HostReservation {
  const snapshotted = row.rooms.length > 0 && row.rooms.every((r) => r.cancellation_tier && r.check_in_at);
  const rooms = row.rooms.map((r): HostReservationRoom => {
    const tier = r.cancellation_tier ?? "standard";
    const checkInAt = date(r.check_in_at);
    const paid = roomPaidParts(r);
    return {
      reservationId: r.reservation_id,
      roomName: r.room_name,
      tierLabel: TIER_LABELS[tier],
      policyLines: checkInAt
        ? describePolicy(
            {
              tier,
              confirmedAt: date(row.confirmed_at) ?? checkInAt,
              checkInAt,
              fullRefundUntil: date(r.full_refund_until),
              policyVersion: policyVersionOf(r),
            },
            row.timezone,
            now,
            { taxesUnstayedNights: keepsUnstayedTax(r.nights) },
          )
        : [],
      cancelledAt: r.cancelled_at,
      paidCents: paid.roomPriceCents + paid.touristTaxCents,
      touristTaxCents: paid.touristTaxCents,
      nights: r.nights.map((n) => n.date),
    };
  });

  const actions = snapshotted && rulesKnown(row)
    ? allowedActions({
        status: row.status,
        checkInAt: new Date(row.rooms[0].check_in_at as string),
        checkInClosesAt: checkInClosesAt({
          arrivalDate: row.check_in_date,
          checkInTime: row.check_in_time,
          checkInUntil: row.check_in_until,
          timeZone: row.timezone,
        }),
        checkOutDate: row.check_out_date,
        timeZone: row.timezone,
        now,
        noShowUntil: hostNoShowDeadline({
          checkOutDate: row.check_out_date,
          checkOutTime: row.check_out_time,
          timeZone: row.timezone,
        }),
      }).filter((a) => !(a === "record_early_departure" && row.departed_early_on))
    : [];

  const names = [...new Set(rooms.map((r) => r.roomName))];
  return {
    id: row.booking_id,
    reference: bookingReference(row.booking_id),
    guestName: row.guest_name ?? "Guest",
    roomName: names.join(" + "),
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    guests: row.guests,
    partyLabel: partyLabel(row),
    extrasLabel: extrasLabel(row),
    atHotelCents: Number(row.pay_at_property_cents),
    status: displayStatus(row, now),
    totalCents: snapshotted ? rooms.reduce((sum, r) => sum + r.paidCents, 0) : Number(row.total_cents),
    timezone: row.timezone,
    checkInTime: row.check_in_time,
    checkOutTime: row.check_out_time,
    timeline: buildHostTimeline(row, now),
    refundedCents: Number(row.refunded_cents),
    refundLeft: refundLeft(roomPaidParts({ nights: row.rooms.flatMap((r) => r.nights) }), {
      roomPriceCents: Number(row.taken_room_price_cents),
      touristTaxCents: Number(row.taken_tourist_tax_cents),
    }),
    outsideRefunds: (row.outside_refunds ?? []).map((r) => ({
      kind: r.source === "dispute" ? "dispute" : "refund",
      amountCents: Number(r.amount_cents),
      at: r.at,
      split:
        r.room_price_cents === null || r.tourist_tax_cents === null
          ? null
          : { roomPriceCents: Number(r.room_price_cents), touristTaxCents: Number(r.tourist_tax_cents) },
    })),
    refundIssue: Number(row.unsettled_refunds) > 0,
    departedEarlyOn: row.departed_early_on,
    activeGuests: row.active_guests,
    rooms,
    actions,
    refundCancels:
      actions.length > 0 &&
      refundCancelsBooking({ status: row.status, checkInAt: new Date(row.rooms[0].check_in_at as string), now }),
    // Narrowed to the viewer's role by loadHostReservations.
    canRetryRefunds: false,
    canChooseRoomRefund: false,
    noShowLine: noShowLine(row),
  };
}

/**
 * The no-show rule for the rooms still booked. Rooms booked under different
 * rules (a version, or a town rule, that changed between them) get the general
 * line: the confirm dialog's refund amount says the rest.
 */
function noShowLine(row: HostReservationRow): string {
  const active = row.rooms.filter((r) => !r.cancelled_at);
  const lines = new Set(
    active.map((r) => policyRuleLines(policyVersionOf(r), { taxesUnstayedNights: keepsUnstayedTax(r.nights) }).noShowHost),
  );
  return lines.size === 1 ? [...lines][0] : "The room price isn't refunded. Tourist tax goes back as each room's rules say.";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Adults 13+, children 2–12, infants under 2: the bands guests book with. */
function partyLabel(row: Pick<HostReservationRow, "adults" | "children" | "infants">): string {
  return [
    plural(row.adults, "adult", "adults"),
    row.children > 0 && plural(row.children, "child", "children"),
    row.infants > 0 && plural(row.infants, "infant", "infants"),
  ]
    .filter(Boolean)
    .join(", ");
}

function extrasLabel(row: Pick<HostReservationRow, "cots" | "extra_beds">): string | null {
  const parts = [
    row.cots > 0 && plural(row.cots, "cot", "cots"),
    row.extra_beds > 0 && plural(row.extra_beds, "extra bed", "extra beds"),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}
