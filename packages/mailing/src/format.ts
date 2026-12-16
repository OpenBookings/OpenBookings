import { formatCents } from "@openbookings/pricing/money";
import { formatStayDate as formatStay, formatStayRange } from "@openbookings/pricing/stay-dates";

/** Cents as a mail shows them: "€1,234.50", always two decimals. */
export function mailCents(cents: number): string {
  return formatCents(cents, { whole: "always-decimals" });
}

/**
 * "Fri 12 Mar 2027" from a YYYY-MM-DD string: a stay date as the guest site
 * writes it, always with the year, since a mail is kept. Read as a calendar
 * date, so the day never moves with the server's time zone.
 */
export function formatStayDate(date: string): string {
  return formatStay(date, { withYear: "always" });
}

/** "Fri 12 Mar 2027 – Sun 14 Mar 2027": a stay, always with the year. */
export function formatStayDates(checkIn: string, checkOut: string): string {
  return formatStayRange(checkIn, checkOut, { withYear: "always" });
}
