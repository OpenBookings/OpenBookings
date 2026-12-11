/** One MapTiler geocoding result, read into the hotel step's address fields. */
export interface GeocodeSuggestion {
  id: string;
  placeName: string;
  center: [number, number];
  street: string;
  city: string;
  country: string;
  postalCode: string;
}

// Postal codes in the place name, for results without a postal_code context (NL, DE, FR, BE, …).
const POSTAL_CODE_RE = /\b([A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}|\d{4,5}(?:\s?[A-Z]{2})?)\b/i;

/**
 * Which context entry is the city, best first. MapTiler lists districts and
 * neighbourhoods (Amsterdam's "Centrum") before the municipality, so taking
 * the first `place` or `locality` filled in a district as the city.
 */
const CITY_TYPES = ["municipality", "place", "locality"] as const;

type ContextEntry = { id: string; text: string };

const ofType = (context: ContextEntry[], type: string) =>
  context.find((c) => c.id === type || c.id.startsWith(`${type}.`))?.text;

export function parseGeocodeFeature(feature: Record<string, unknown>): GeocodeSuggestion {
  const context = (feature.context as ContextEntry[] | undefined) ?? [];
  const placeName = (feature.place_name as string) ?? "";
  const postalCode =
    ofType(context, "postal_code") ?? ofType(context, "postcode") ?? ofType(context, "zip") ??
    POSTAL_CODE_RE.exec(placeName)?.[1] ?? "";
  const city = CITY_TYPES.map((t) => ofType(context, t)).find(Boolean) ?? "";
  const streetNum = (feature.address as string) ?? "";
  const streetName = (feature.text as string) ?? "";

  return {
    id: (feature.id as string) ?? placeName,
    placeName,
    center: feature.center as [number, number],
    street: streetNum ? `${streetName} ${streetNum}` : streetName,
    city,
    country: ofType(context, "country") ?? "",
    postalCode,
  };
}
