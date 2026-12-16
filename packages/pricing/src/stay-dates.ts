/**
 * One way to write a stay, for the guest site and the guest emails.
 *
 * Day first, then the month: "Fri 18 Dec", "Fri 18 Dec – Sun 20 Dec" (full) or
 * "18–20 Dec" (short). A stay's dates are calendar dates (`YYYY-MM-DD`, a
 * `date` column has no time zone), so they are read and written in UTC and
 * never move with the server's or the browser's zone.
 *
 * The names are spelled here rather than asked of Intl: en-GB writes September
 * "Sep" in one runtime and "Sept" in another, and a server-rendered label has
 * to match what the browser renders.
 */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * When the year is written: "auto" when the date (or the stay) isn't all in
 * today's year, "always" for text that is kept, such as emails, and "never"
 * for a field too narrow for it, where a calendar beside it gives the year.
 */
export type StayYear = "auto" | "always" | "never";

export type StayDateOptions = {
  /** Today as `YYYY-MM-DD`, for "auto". Defaults to the current UTC date. */
  today?: string;
  withYear?: StayYear;
  /** Leave the weekday out: "18 Dec". Defaults to true (with the weekday). */
  weekday?: boolean;
};

export type StayRangeOptions = {
  today?: string;
  withYear?: StayYear;
  /** "full": "Fri 18 Dec – Sun 20 Dec"; "short": "18–20 Dec". Defaults to "full". */
  length?: "full" | "short";
};

type Parts = { year: number; month: number; day: number; weekday: number };

function parts(iso: string): Parts {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), weekday: d.getUTCDay() };
}

const yearOf = (iso: string) => Number(iso.slice(0, 4));
const currentYear = (today?: string) => (today ? yearOf(today) : new Date().getUTCFullYear());

function write(p: Parts, o: { weekday: boolean; year: boolean }): string {
  const day = `${p.day} ${MONTHS[p.month]}`;
  return `${o.weekday ? `${WEEKDAYS[p.weekday]} ` : ""}${day}${o.year ? ` ${p.year}` : ""}`;
}

/**
 * Whether a stay is written with its year under "auto": when either end is
 * outside today's year, which covers a stay across New Year.
 */
export function stayShowsYear(checkIn: string, checkOut: string, today?: string): boolean {
  const now = currentYear(today);
  return yearOf(checkIn) !== now || yearOf(checkOut) !== now;
}

/** "Fri 18 Dec"; "Fri 18 Dec 2027" when not this year (or always, by option); "18 Dec" without the weekday. */
export function formatStayDate(iso: string, opts: StayDateOptions = {}): string {
  const { withYear = "auto", weekday = true } = opts;
  const year = withYear === "always" || (withYear === "auto" && yearOf(iso) !== currentYear(opts.today));
  return write(parts(iso), { weekday, year });
}

/**
 * A stay, check-in to check-out.
 *
 * - full: "Fri 18 Dec – Sun 20 Dec"
 * - short: "18–20 Dec" within a month, "30 Jan – 2 Feb" across months
 * - with the year on both ends: "Wed 30 Dec 2026 – Sat 2 Jan 2027", "30 Dec 2026 – 2 Jan 2027"
 */
export function formatStayRange(checkIn: string, checkOut: string, opts: StayRangeOptions = {}): string {
  const { withYear = "auto", length = "full" } = opts;
  const year = withYear === "always" || (withYear === "auto" && stayShowsYear(checkIn, checkOut, opts.today));
  const from = parts(checkIn);
  const to = parts(checkOut);
  if (length === "full") return `${write(from, { weekday: true, year })} – ${write(to, { weekday: true, year })}`;
  if (from.year === to.year && from.month === to.month) {
    return `${from.day}–${write(to, { weekday: false, year })}`;
  }
  return `${write(from, { weekday: false, year })} – ${write(to, { weekday: false, year })}`;
}
