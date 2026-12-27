/**
 * Writes data/eu-cities.json, the city list a self-hosted site searches
 * instead of our Algolia index (lib/search/local-cities.ts).
 *
 *   curl -O https://download.geonames.org/export/dump/cities5000.zip && unzip cities5000.zip
 *   bun apps/web/scripts/build-cities.ts cities5000.txt
 *
 * Source: GeoNames (https://www.geonames.org), CC BY 4.0. Places in the EU
 * with 5,000 people or more; not the districts of a city (PPLX) or places
 * that no longer exist.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { EU_COUNTRIES } from "../lib/search/eu-countries";

const input = process.argv[2];
if (!input) throw new Error("Usage: bun build-cities.ts cities5000.txt");

const SKIPPED = new Set(["PPLX", "PPLH", "PPLQ", "PPLW"]);
/** Other names are kept for places people know under several: The Hague and Den Haag. */
const OTHER_NAMES_FROM = 50_000;
const LATIN = /^[\p{Script=Latin}\p{M}' .-]{3,30}$/u;

const cities = readFileSync(input, "utf8")
  .split("\n")
  .map((line) => line.split("\t"))
  .filter((c) => c.length > 14 && EU_COUNTRIES.has(c[8]!) && !SKIPPED.has(c[7]!))
  .map((c) => {
    const [name, ascii, population] = [c[1]!, c[2]!, Number(c[14])];
    const others = population >= OTHER_NAMES_FROM ? [...new Set(c[3]!.split(","))].filter((n) => LATIN.test(n) && n !== name && n !== ascii) : [];
    return [name, c[8]!, Number(Number(c[4]).toFixed(4)), Number(Number(c[5]).toFixed(4)), population, [...(ascii === name ? [] : [ascii]), ...others].join("|")] as const;
  })
  .sort((a, b) => b[4] - a[4]);

writeFileSync(new URL("../data/eu-cities.json", import.meta.url), `[\n${cities.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`);
console.log(`${cities.length} cities`);
