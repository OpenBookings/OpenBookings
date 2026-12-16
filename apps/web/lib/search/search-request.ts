import { formatDateRange } from "@/components/search/stay-poster-data";
import { nightsBetween } from "@/lib/search-results";
import { partyFromParams } from "@/app/p/[hotel_slug]/_lib/stay";

/** One search, as the /search URL holds it. Dates are YYYY-MM-DD, or empty. */
export type SearchCriteria = {
  destination: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  infants: number;
  rooms: number;
  lat: string | null;
  lon: string | null;
};

export type SearchFailure = { message: string; canRetry: boolean };

const SEARCH_UNAVAILABLE = "Search is unavailable right now";

/**
 * The search in a /search URL. The party is read as the property page reads
 * it (partyFromParams): whole numbers only, a missing or garbled count falls
 * back to the default (2 adults, 1 room), and the rest is clamped to what the
 * guest picker allows.
 */
export function readSearch(params: URLSearchParams): SearchCriteria {
  return {
    destination: params.get("destination") ?? "",
    checkIn: params.get("arrival") ?? "",
    checkOut: params.get("departure") ?? "",
    ...partyFromParams(params),
    lat: params.get("lat"),
    lon: params.get("lon"),
  };
}

export function hasDestination(s: Pick<SearchCriteria, "destination" | "lat" | "lon">): boolean {
  return Boolean(s.destination.trim() || (s.lat && s.lon));
}

/** Whether the stay has both dates; without them the search lists hotels, not prices. */
export function isDated(s: SearchCriteria): boolean {
  return Boolean(s.checkIn && s.checkOut);
}

/** Whether there is enough to ask the server for hotels: a destination is enough. */
export function isSearchable(s: SearchCriteria): boolean {
  return hasDestination(s);
}

export type SearchBlocker = { field: "destination" | "dates"; message: string };

/** What stops the search bar from searching, if anything. A missing destination comes first. */
export function searchBlocker(s: SearchCriteria): SearchBlocker | null {
  if (!hasDestination(s)) return { field: "destination", message: "Enter a destination to start searching." };
  if (s.checkIn && !s.checkOut) return { field: "dates", message: "Choose a check-out date." };
  if (s.checkOut && !s.checkIn) return { field: "dates", message: "Choose a check-in date." };
  return null;
}

/** The /search URL for a search; `readSearch` reads it back. */
export function searchHref(s: SearchCriteria): string {
  const params = new URLSearchParams();
  if (s.destination) params.set("destination", s.destination);
  if (s.checkIn) params.set("arrival", s.checkIn);
  if (s.checkOut) params.set("departure", s.checkOut);
  if (s.adults) params.set("adults", String(s.adults));
  if (s.children) params.set("children", String(s.children));
  if (s.infants) params.set("infants", String(s.infants));
  if (s.rooms) params.set("rooms", String(s.rooms));
  if (s.lat && s.lon) {
    params.set("lat", s.lat);
    params.set("lon", s.lon);
  }
  return `/search?${params.toString()}`;
}

/** The query for GET /api/query. */
export function searchApiQuery(s: SearchCriteria): string {
  const params = new URLSearchParams();
  if (isDated(s)) {
    params.set("checkin", s.checkIn);
    params.set("checkout", s.checkOut);
  }
  params.set("adults", String(s.adults));
  params.set("children", String(s.children));
  params.set("infants", String(s.infants));
  params.set("rooms", String(s.rooms));
  // The server resolves the name; coordinates only if the URL carries them.
  if (s.destination) params.set("destination", s.destination);
  if (s.lat && s.lon) {
    params.set("lat", s.lat);
    params.set("lon", s.lon);
  }
  return params.toString();
}

/** The stay for a hotel link. The property page reads it under the same names as /api/query. */
export function stayQuery(s: SearchCriteria): string {
  if (!s.checkIn || !s.checkOut) return "";
  const params = new URLSearchParams({
    checkin: s.checkIn,
    checkout: s.checkOut,
    adults: String(s.adults),
    children: String(s.children),
    rooms: String(s.rooms),
  });
  if (s.infants > 0) params.set("infants", String(s.infants));
  return `?${params.toString()}`;
}

const counted = (n: number, one: string, many: string) => (n > 0 ? `${n} ${n === 1 ? one : many}` : null);

/** "Searching Rome, 15–17 Jan, 2 adults…". Leaves out anything a hand-typed URL got wrong. */
export function searchingLabel(s: SearchCriteria): string {
  const parts = [
    s.destination.trim() || null,
    nightsBetween(s.checkIn, s.checkOut) === null ? null : formatDateRange(s.checkIn, s.checkOut),
    counted(s.adults, "adult", "adults"),
    counted(s.children, "child", "children"),
    counted(s.infants, "infant", "infants"),
    s.rooms > 1 ? `${s.rooms} rooms` : null,
  ].filter((part) => part !== null);
  // Without a place, dates and guests alone say little.
  return s.destination.trim() ? `Searching ${parts.join(", ")}…` : "Searching…";
}

/** What to tell the guest when a search fails. `status` is null when no answer came back at all. */
export function searchFailure(
  status: number | null,
  body: { error?: string; errors?: string[] } | null,
): SearchFailure {
  // A 400 is about the search itself: sending the same one again can't help.
  if (status === 400) return { message: body?.errors?.[0] ?? "We couldn't run this search", canRetry: false };
  return { message: body?.error ?? SEARCH_UNAVAILABLE, canRetry: true };
}
