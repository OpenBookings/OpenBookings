import type { NavItem } from "./nav-main";

/** The pages that stay empty until the first booking (decision 22). */
const EMPTY_UNTIL_FIRST_BOOKING = ["/dashboard/bookings/reservations", "/dashboard/bookings/reviews"];
const ANALYTICS_PREFIX = "/dashboard/analytics/";

const fillsWithBookings = (url: string) =>
  EMPTY_UNTIL_FIRST_BOOKING.includes(url) || url.startsWith(ANALYTICS_PREFIX);

/**
 * Before an organisation's first booking, Reservations, Reviews and every
 * Analytics page are greyed (not hidden): they still open, each with its own
 * empty state. Not the no-access grey, which has no link.
 */
export function muteBeforeFirstBooking(items: NavItem[], hasBookings: boolean): NavItem[] {
  if (hasBookings) return items;
  return items.map((item) => ({
    ...item,
    muted: item.muted || fillsWithBookings(item.url) || undefined,
    items: item.items?.map((sub) => (fillsWithBookings(sub.url) ? { ...sub, muted: true } : sub)),
  }));
}
