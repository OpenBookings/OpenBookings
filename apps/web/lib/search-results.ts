import type { UnavailableReason } from "@openbookings/pricing";
import { DEFAULT_FOCAL, type StayPosterData } from "@/components/search/stay-poster-data";

/** Shape returned by GET /api/query — see resolveSearchResults() in @openbookings/pricing */
export interface HotelSearchApiResult {
  hotel_id: string;
  hotel_name: string;
  hotel_slug: string;
  city: string;
  country: string;
  hero_image_url: string | null;
  /** Metres from the searched point. */
  distance_m?: number;
  room_name: string;
  room_description: string;
  currency: string;
  is_refundable: boolean;
  /**
   * ISO instant until which this stay can still be cancelled for free; null
   * when it can't. Absent on searches without dates.
   */
  free_cancellation_until?: string | null;
  /** All-in cents, for all `rooms` rooms searched, each with its share of the party. */
  total_price_cents: number;
  /** How many rooms `total_price_cents` is for. Absent from older responses: one. */
  rooms?: number;
  nights: { date: string }[];
  /**
   * Whether the stay can be booked. Unbookable hotels only come back in
   * testing mode, after the bookable ones.
   */
  availability?: { bookable: boolean; reason: UnavailableReason | null };
}

function utcDay(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return NaN;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const t = Date.UTC(y, m - 1, d);
  // Date.UTC rolls 2027-13-01 over to 2028-01-01; a date that rolls over is not a date.
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t : NaN;
}

/** Whole nights between two YYYY-MM-DD dates, or null if unknown or not a forward stay. */
export function nightsBetween(checkIn: string, checkOut: string): number | null {
  const nights = (utcDay(checkOut) - utcDay(checkIn)) / 86_400_000;
  return Number.isInteger(nights) && nights > 0 ? nights : null;
}

const CDN_ORIGIN = "https://cdn.openbookings.co";

/** Absolute URL for a stored image path; relative paths live under the hotel's folder on the CDN. */
export function resolveCoverUrl(hotelId: string, url: string): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${CDN_ORIGIN}/${hotelId}/${url.replace(/^\/+/, "")}`;
}

export function mapSearchResult(result: HotelSearchApiResult): StayPosterData {
  const nights = result.nights.length;
  const coverUrl = result.hero_image_url ? resolveCoverUrl(result.hotel_id, result.hero_image_url) : null;
  return {
    id: result.hotel_id,
    name: result.hotel_name,
    slug: result.hotel_slug,
    location: `${result.city}, ${result.country}`,
    distanceKm: Number.isFinite(result.distance_m) ? (result.distance_m as number) / 1000 : null,
    // "Free cancellation" only while the free window for these dates is open.
    // Without dates there is no window to speak of.
    refundable:
      nights === 0
        ? false
        : result.free_cancellation_until !== undefined
          ? result.free_cancellation_until !== null
          : result.is_refundable,
    // Host highlights aren't modelled yet.
    highlights: [],
    // Tint and focal point come from the cover pipeline, which doesn't exist yet.
    cover: coverUrl ? { url: coverUrl, tint: null, focalX: DEFAULT_FOCAL.x, focalY: DEFAULT_FOCAL.y } : null,
    availability:
      nights > 0
        ? { status: "available", nights, totalCents: result.total_price_cents, rooms: result.rooms ?? 1 }
        : { status: "undated" },
  };
}
