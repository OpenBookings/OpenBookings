import { BRAND_NAME } from "@openbookings/site-config";
export const PAGE_IDS = ["revenue", "occupancy", "booking-patterns", "pricing", "guests"] as const;
export type PageId = (typeof PAGE_IDS)[number];

export interface PageMeta {
  title: string;
  description: string;
  path: string;
}

export const PAGES: Record<PageId, PageMeta> = {
  revenue: {
    title: "Revenue",
    description: `Room revenue from your ${BRAND_NAME} bookings, and the commission on it.`,
    path: "/dashboard/analytics/revenue",
  },
  occupancy: {
    title: "Nights sold",
    description: `Nights sold of the nights you offer on ${BRAND_NAME}, and what is still open.`,
    path: "/dashboard/analytics/occupancy",
  },
  "booking-patterns": {
    title: "Booking patterns",
    description: "When guests book, how long they stay, and who cancels.",
    path: "/dashboard/analytics/booking-patterns",
  },
  pricing: {
    title: "Pricing",
    description: "What guests paid per night, and the discounts from your pricing rules.",
    path: "/dashboard/analytics/pricing",
  },
  guests: {
    title: "Guests",
    description: "Where your bookers live, and who is in each booking.",
    path: "/dashboard/analytics/guests",
  },
};

/** The filters that follow a host from one analytics page to the next. */
const CARRIED_PARAMS = ["period", "from", "to", "compare", "demo"] as const;

/** `?period=…` with only the carried params, or an empty string. */
export function carryQuery(search: URLSearchParams): string {
  const kept = new URLSearchParams();
  for (const key of CARRIED_PARAMS) {
    const value = search.get(key);
    if (value !== null) kept.set(key, value);
  }
  const query = kept.toString();
  return query ? `?${query}` : "";
}
