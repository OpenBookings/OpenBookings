import { parseStayInput, type StayInput } from "@/lib/booking/stay-input";
import { pointBoundErrors } from "./search-bounds";

/** How far from the searched point a hotel may be, in metres. */
export const SEARCH_RADIUS_M = 250_000;

type Where = {
  lat: number;
  lon: number;
  /** The destination label the guest searched, for naming generated demo hotels. */
  place: string | null;
};

/** No dates: the hotels in the area, unpriced. */
export type UndatedSearch = Where & { dated: false };
export type DatedSearch = StayInput & Where & { dated: true };
export type SearchInput = DatedSearch | UndatedSearch;

/**
 * Parse and validate URL params. Nothing reaches generate_series unless this
 * passes. Neither date means an undated search (guest params are ignored);
 * exactly one date is an error, as it was before.
 */
export function parseSearchParams(
  searchParams: URLSearchParams,
  today: string,
): { input: SearchInput | null; errors: string[] } {
  const errors: string[] = [];
  const coordinate = (name: "lat" | "lon"): number => {
    const v = searchParams.get(name);
    if (v == null || v === "") {
      errors.push(`${name} is required`);
      return NaN;
    }
    const n = Number(v);
    if (Number.isNaN(n)) errors.push(`${name} must be a number`);
    return n;
  };
  const lat = coordinate("lat");
  const lon = coordinate("lon");
  if (errors.length === 0) errors.push(...pointBoundErrors({ lat, lon }));

  const place = searchParams.get("place")?.trim().slice(0, 200) || null;
  const hasDate = (name: string) => (searchParams.get(name) ?? "") !== "";
  if (!hasDate("checkin") && !hasDate("checkout")) {
    if (errors.length > 0) return { input: null, errors };
    return { input: { dated: false, lat, lon, place }, errors };
  }

  const stay = parseStayInput(searchParams, today);
  if (!stay.ok) errors.push(...stay.errors);
  if (errors.length > 0 || !stay.ok) return { input: null, errors };
  return { input: { ...stay.value, dated: true, lat, lon, place }, errors };
}
