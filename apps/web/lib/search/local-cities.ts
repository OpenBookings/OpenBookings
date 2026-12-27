import cities from "@/data/eu-cities.json";
import type { CityHit } from "./resolve-destination";

/**
 * City search without an outside service, for self-hosted sites. The list is
 * from GeoNames (CC BY 4.0), biggest first: see scripts/build-cities.ts.
 * Server only: it is too big for the browser, which asks /api/cities.
 */

type City = [name: string, country: string, lat: number, lng: number, population: number, otherNames: string];

/** Lower case without accents, so "koln" finds Köln. */
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

let index: { hit: CityHit; country: string; names: string[] }[] | undefined;

function load() {
  index ??= (cities as City[]).map(([city, iso2, lat, lng, population, others]) => {
    const country = countryNames.of(iso2) ?? iso2;
    const names = [...new Set([city, ...(others ? others.split("|") : [])].map(norm))];
    return { hit: { objectID: `${iso2}:${lat},${lng}:${city}`, city, iso2, country, lat, lng, population }, country: norm(country), names };
  });
  return index;
}

/** Places whose name starts with `query`, a whole match first, then the biggest. "Paris, Fr" narrows to a country. */
export function searchLocalCities(query: string, limit = 10): CityHit[] {
  const [place = "", country = ""] = query.slice(0, 100).split(",").map(norm);
  if (!place) return [];
  const exact: CityHit[] = [];
  const starts: CityHit[] = [];
  for (const entry of load()) {
    if (country && !entry.country.startsWith(country)) continue;
    if (entry.names.includes(place)) exact.push(entry.hit);
    else if (starts.length < limit && entry.names.some((name) => name.startsWith(place))) starts.push(entry.hit);
  }
  return [...exact, ...starts].slice(0, limit);
}
