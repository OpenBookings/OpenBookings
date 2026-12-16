// What the search bar shows in its fields.

import { formatStayDate, formatStayRange } from "@openbookings/pricing/stay-dates";

// The dates being searched are always ahead and the calendar beside them
// names the year, so these narrow fields leave it out.

/** "28 Dec": day first, as every stay is written (@openbookings/pricing/stay-dates). */
export function shortDate(isoDate: string): string {
  return formatStayDate(isoDate, { weekday: false, withYear: "never" });
}

/** "28–31 Dec", "28 Dec – 2 Jan": short enough for half a phone's width. */
export function compactDateRange(checkIn: string, checkOut: string): string {
  if (!checkIn) return "Add dates";
  if (!checkOut) return `${shortDate(checkIn)} –`;
  return formatStayRange(checkIn, checkOut, { length: "short", withYear: "never" });
}

/** "2 guests", "3 guests + 1 infant · 2 rooms": one room goes without saying. */
export function compactGuests(adults: number, children: number, infants: number, rooms: number): string {
  const guests = adults + children;
  let label = `${guests} ${guests === 1 ? "guest" : "guests"}`;
  if (infants > 0) label += ` + ${infants} ${infants === 1 ? "infant" : "infants"}`;
  if (rooms > 1) label += ` · ${rooms} rooms`;
  return label;
}
