// What the search bar shows in its fields.

/** A YYYY-MM-DD date as the local day it names (bare, it would parse as UTC midnight). */
function localDay(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00`);
}

export function shortDate(isoDate: string): string {
  return localDay(isoDate).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Dec 28–31", "Dec 28–Jan 2": short enough for half a phone's width. */
export function compactDateRange(checkIn: string, checkOut: string): string {
  if (!checkIn) return "Add dates";
  if (!checkOut) return `${shortDate(checkIn)} –`;
  const from = localDay(checkIn);
  const to = localDay(checkOut);
  const sameMonth = from.getFullYear() === to.getFullYear() && from.getMonth() === to.getMonth();
  return sameMonth ? `${shortDate(checkIn)}–${to.getDate()}` : `${shortDate(checkIn)}–${shortDate(checkOut)}`;
}

/** "2 guests", "3 guests + 1 infant · 2 rooms": one room goes without saying. */
export function compactGuests(adults: number, children: number, infants: number, rooms: number): string {
  const guests = adults + children;
  let label = `${guests} ${guests === 1 ? "guest" : "guests"}`;
  if (infants > 0) label += ` + ${infants} ${infants === 1 ? "infant" : "infants"}`;
  if (rooms > 1) label += ` · ${rooms} rooms`;
  return label;
}
