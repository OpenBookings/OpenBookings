import {
  knowsPolicyVersion,
  localTimeToUtc,
  POLICY_VERSION,
  policyRules,
  UNKNOWN_RULES_LINE,
  type BookingStatus,
  type CancellationTier,
} from '@openbookings/pricing';
import { formatCents } from '@openbookings/pricing/money';
import { formatStayDate, stayShowsYear, type StayDateOptions } from '@openbookings/pricing/stay-dates';
import type { GuestBookingRow } from './shape';

/**
 * The booking as a guest reads it: the trip (dates, nights, a countdown), one
 * sentence for right now, and the milestones in order with "Today" among them.
 * Each milestone carries the rule that starts there, so the policy reads top
 * to bottom. Formatted here, on the server, in the property's time zone.
 */

/** Whether this release has the rules every room was booked under. */
export const rulesKnown = (row: GuestBookingRow) =>
  row.rooms.every((r) => r.policy_version === undefined || knowsPolicyVersion(r.policy_version));

/**
 * Annex B B.5.2 as it applies to this booking, by the rules it was made under.
 */
function earlyDepartureDetail(row: GuestBookingRow, nights: number): string {
  if (!rulesKnown(row)) return UNKNOWN_RULES_LINE;
  const version = row.rooms.find((r) => r.check_in_at)?.policy_version;
  const { earlyDeparture } = policyRules(version === undefined ? POLICY_VERSION : version);
  if (earlyDeparture.kind === 'hotel_decides') {
    return "Leaving early? The hotel decides whether to refund the nights you don't stay.";
  }
  return nights > earlyDeparture.nights
    ? `Leaving early? The next ${earlyDeparture.nights} nights are still charged.`
    : 'Leaving early? The remaining nights are still charged.';
}

export type Tone = 'free' | 'fee' | 'stay' | 'done' | 'cancelled' | 'noshow';

export type Step = {
  key: string;
  label: string;
  date: string;
  time: string | null;
  /** A second line under the label, e.g. which rooms a deadline is for. */
  note?: string;
  /** What changes from this point on, in a sentence. */
  detail?: string;
  state: 'past' | 'today' | 'future';
  /** Colours the dot when the step is an outcome (cancelled, no-show). */
  tone?: Tone;
};

type Trip = {
  checkInDate: string;
  checkInTime: string;
  checkOutDate: string;
  checkOutTime: string;
  nights: number;
  /** "9 days to go", "Tomorrow", "Today", "Happening now"; null once it's over or cancelled. */
  countdown: string | null;
};

export type Timeline = {
  trip: Trip;
  headline: { tone: Tone; eyebrow: string; sentence: string };
  steps: Step[];
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const timeFormat = new Map<string, Intl.DateTimeFormat>();
const isoDayFormat = new Map<string, Intl.DateTimeFormat>();

function fmt(cache: Map<string, Intl.DateTimeFormat>, timeZone: string, opts: Intl.DateTimeFormatOptions) {
  let f = cache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone, ...opts });
    cache.set(timeZone, f);
  }
  return f;
}

/** The calendar day (YYYY-MM-DD) at `d` in `tz`. */
const isoDayIn = (d: number, tz: string) =>
  fmt(isoDayFormat, tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d)).split('/').reverse().join('-');
/** "Sat 28 Nov": the day at `d` in the property's zone, written as every stay date is. */
const dayOf = (d: number, tz: string, year: StayDateOptions) => formatStayDate(isoDayIn(d, tz), year);
const timeOf = (d: number, tz: string) =>
  fmt(timeFormat, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d));
const when = (d: number, tz: string, year: StayDateOptions) => `${dayOf(d, tz, year)}, ${timeOf(d, tz)}`;
/** "Sat 28 Nov, 14:00" in the property's time zone; the year too when it isn't this year there. */
export const formatWhen = (d: Date, tz: string, now: Date = new Date()) =>
  when(d.getTime(), tz, { today: isoDayIn(now.getTime(), tz) });

/** Check-out: the property's check-out time on the check-out date, in its zone. */
function checkOutAt(row: GuestBookingRow): number {
  return localTimeToUtc(row.check_out_date, row.check_out_time, row.timezone).getTime();
}

/**
 * The status as the guest reads it. Nothing moves a booking to `completed`, so
 * a confirmed or checked-in stay reads as completed once its check-out has
 * passed in the property's zone; a booking whose rooms are all cancelled reads
 * as cancelled. The page's header and its timeline both read this, so they
 * always agree.
 */
export function displayStatus(row: GuestBookingRow, now: Date): BookingStatus {
  if (row.status === 'cancelled' || (row.rooms.length > 0 && row.rooms.every((r) => r.cancelled_at))) return 'cancelled';
  if ((row.status === 'confirmed' || row.status === 'checked_in') && now.getTime() >= checkOutAt(row)) return 'completed';
  return row.status;
}

/** "12 days", "5 hours", "under an hour". */
export function timeLeft(ms: number): string {
  if (ms >= 2 * DAY) return `${Math.floor(ms / DAY)} days`;
  if (ms >= 2 * HOUR) return `${Math.floor(ms / HOUR)} hours`;
  if (ms >= HOUR) return '1 hour';
  return 'under an hour';
}

type Point = { key: string; at: number; label: string; showTime: boolean; note?: string; detail?: string; tone?: Tone };

export function buildTimeline(row: GuestBookingRow, now: Date): Timeline {
  const tz = row.timezone;
  const t = now.getTime();
  const snapshotCheckIn = row.rooms.find((r) => r.check_in_at)?.check_in_at;
  const checkIn = snapshotCheckIn
    ? Date.parse(snapshotCheckIn)
    : localTimeToUtc(row.check_in_date, row.check_in_time ?? '15:00', tz).getTime();
  const checkOut = checkOutAt(row);
  const booked = Math.min(row.confirmed_at ? Date.parse(row.confirmed_at) : checkIn, checkIn);

  const nights = Math.round(
    (Date.parse(`${row.check_out_date}T00:00:00Z`) - Date.parse(`${row.check_in_date}T00:00:00Z`)) / DAY,
  );
  const active = row.rooms.filter((r) => !r.cancelled_at);
  const status = displayStatus(row, now);
  const cancelled = status === 'cancelled';
  const noShow = status === 'no_show';
  const over = status === 'completed';

  // Dates read as the guest's stay does: with the year on every date once the
  // stay isn't all in this year (across New Year, say), else on a date that isn't.
  const today = isoDayIn(t, tz);
  const year: StayDateOptions = {
    today,
    withYear: stayShowsYear(row.check_in_date, row.check_out_date, today) ? 'always' : 'auto',
  };
  const day = (d: number) => dayOf(d, tz, year);

  // Rooms that share a policy share a deadline.
  const groups = new Map<string, { tier: CancellationTier; deadline: number | null; rooms: string[] }>();
  const known = rulesKnown(row);
  for (const r of known ? active : []) {
    const tier = r.cancellation_tier ?? 'standard';
    const raw = tier === 'non_refundable' || !r.full_refund_until ? null : Date.parse(r.full_refund_until);
    // A deadline already gone when the guest booked never gave them a free window.
    const deadline = raw !== null && raw > booked && raw < checkIn ? raw : null;
    const key = `${tier}|${deadline}`;
    const g = groups.get(key) ?? { tier, deadline, rooms: [] };
    g.rooms.push(r.room_name);
    groups.set(key, g);
  }
  const several = groups.size > 1;
  const roomsOf = (g: { rooms: string[] }) => (several ? g.rooms.join(', ') : undefined);

  // ── Steps, each with the rule that starts there ──
  const live = !cancelled && !noShow && !over;
  const points: Point[] = [{ key: 'booked', at: booked, label: 'Booked', showTime: false }];
  if (cancelled) {
    const stamps = row.rooms.map((r) => (r.cancelled_at ? Date.parse(r.cancelled_at) : NaN)).filter(Number.isFinite);
    const at = Math.max(stamps.length ? Math.max(...stamps) : booked, booked);
    points.push({ key: 'cancelled', at, label: 'Cancelled', showTime: false, tone: 'cancelled' });
  } else {
    for (const g of groups.values()) {
      if (g.deadline !== null) {
        points.push({
          key: `deadline-${points.length}`,
          at: g.deadline,
          label: 'Free cancellation ends',
          note: roomsOf(g),
          showTime: true,
        });
      }
    }
    points.push(
      noShow
        ? { key: 'check-in', at: checkIn, label: 'No-show', showTime: false, tone: 'noshow' }
        : { key: 'check-in', at: checkIn, label: 'Check-in', showTime: true },
      {
        key: 'check-out',
        at: checkOut,
        label: 'Check-out',
        showTime: true,
        detail: earlyDepartureDetail(row, nights),
      },
    );
  }
  points.sort((a, b) => a.at - b.at);

  const steps: Step[] = points.map((p) => {
    const state = p.at <= t ? 'past' : 'future';
    return {
      key: p.key,
      label: p.label,
      date: day(p.at),
      time: p.showTime ? timeOf(p.at, tz) : null,
      ...(p.note ? { note: p.note } : {}),
      // A rule only matters while it is still ahead.
      ...(p.detail && live && state === 'future' ? { detail: p.detail } : {}),
      ...(p.tone ? { tone: p.tone } : {}),
      state,
    };
  });
  // "Today" sits among the steps while anything is still ahead.
  const ahead = steps.findIndex((s) => s.state === 'future');
  if (ahead > 0) {
    steps.splice(ahead, 0, { key: 'today', label: 'Today', date: day(t), time: null, state: 'today' });
  }

  // ── The trip ──
  const daysToGo = Math.round((Date.parse(`${row.check_in_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
  const trip: Trip = {
    checkInDate: day(checkIn),
    checkInTime: timeOf(checkIn, tz),
    checkOutDate: day(checkOut),
    checkOutTime: timeOf(checkOut, tz),
    nights,
    countdown: cancelled || noShow || over
      ? null
      : t >= checkIn
        ? 'Happening now'
        : daysToGo <= 0
          ? 'Today'
          : daysToGo === 1
            ? 'Tomorrow'
            : `${daysToGo} days to go`,
  };

  return { trip, headline: headline(), steps };

  function headline(): Timeline['headline'] {
    if (cancelled) {
      const refundedCents = Number(row.refunded_cents);
      return {
        tone: 'cancelled',
        eyebrow: 'Cancelled',
        sentence:
          refundedCents > 0
            ? `${formatCents(refundedCents, { whole: 'always-decimals' })} is refunded to your card.`
            : 'Nothing was refunded for this booking.',
      };
    }
    if (noShow) {
      return { tone: 'noshow', eyebrow: 'No-show', sentence: "The stay wasn't refunded. Message the property if this is a mistake." };
    }
    if (over) {
      return { tone: 'done', eyebrow: 'Stay completed', sentence: `You checked out on ${day(checkOut)}.` };
    }
    if (t >= checkIn) {
      return {
        tone: 'stay',
        eyebrow: row.status === 'checked_in' ? "You're checked in" : 'Check-in is open',
        sentence: `Check-out is on ${day(checkOut)}.`,
      };
    }
    // Before check-in: the earliest free window still open decides.
    const open = [...groups.values()]
      .map((g) => g.deadline)
      .filter((d): d is number => d !== null && d > t)
      .sort((a, b) => a - b);
    if (open.length) {
      const some = open.length < groups.size ? ' for some rooms' : '';
      return {
        tone: 'free',
        eyebrow: `Free cancellation${some}`,
        sentence: `Cancel before ${when(open[0], tz, year)} for a full refund.`,
      };
    }
    return {
      tone: 'fee',
      eyebrow: `Check-in in ${timeLeft(checkIn - t)}`,
      sentence: `Check in from ${when(checkIn, tz, year)}.${known ? " Cancelling now won't refund the room price." : ''}`,
    };
  }
}
