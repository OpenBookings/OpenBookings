/**
 * The time zone a new property starts with, from its country and location.
 *
 * Every EU member state has one mainland zone. Two have islands an hour
 * behind it: Spain's Canary Islands (Atlantic/Canary) and Portugal's Azores
 * (Atlantic/Azores). Madeira keeps Lisbon's offset but has its own IANA name.
 * Those are told apart by longitude, which the hotel step's map pin gives.
 *
 * Check-in times and free-cancellation deadlines are read in this zone, so a
 * wrong one moves them by an hour. The host can still change it in the
 * editor's Location section.
 */
export const EU_COUNTRY_TIMEZONE: Readonly<Record<string, string>> = {
  AT: "Europe/Vienna",
  BE: "Europe/Brussels",
  BG: "Europe/Sofia",
  CY: "Asia/Nicosia",
  CZ: "Europe/Prague",
  DE: "Europe/Berlin",
  DK: "Europe/Copenhagen",
  EE: "Europe/Tallinn",
  ES: "Europe/Madrid",
  FI: "Europe/Helsinki",
  FR: "Europe/Paris",
  GR: "Europe/Athens",
  HR: "Europe/Zagreb",
  HU: "Europe/Budapest",
  IE: "Europe/Dublin",
  IT: "Europe/Rome",
  LT: "Europe/Vilnius",
  LU: "Europe/Luxembourg",
  LV: "Europe/Riga",
  MT: "Europe/Malta",
  NL: "Europe/Amsterdam",
  PL: "Europe/Warsaw",
  PT: "Europe/Lisbon",
  RO: "Europe/Bucharest",
  SE: "Europe/Stockholm",
  SI: "Europe/Ljubljana",
  SK: "Europe/Bratislava",
};

/** Only for a country outside the EU, which onboarding refuses before this runs. */
const FALLBACK_TIMEZONE = "Europe/Amsterdam";

/** West of this longitude Spain is the Canary Islands (mainland Spain ends near −9.3°). */
const CANARY_WEST_OF = -12;
/** West of this, Portugal is the Azores; between this and MADEIRA_WEST_OF, Madeira. */
const AZORES_WEST_OF = -24;
const MADEIRA_WEST_OF = -15;

export function propertyTimezone(country: string, coordinates?: readonly [number, number] | null): string {
  const code = country.trim().toUpperCase();
  const iso = code === "EL" ? "GR" : code; // VAT and VIES say EL for Greece
  const lon = coordinates?.[0];
  if (typeof lon === "number" && Number.isFinite(lon)) {
    if (iso === "ES" && lon < CANARY_WEST_OF) return "Atlantic/Canary";
    if (iso === "PT" && lon < AZORES_WEST_OF) return "Atlantic/Azores";
    if (iso === "PT" && lon < MADEIRA_WEST_OF) return "Atlantic/Madeira";
  }
  return EU_COUNTRY_TIMEZONE[iso] ?? FALLBACK_TIMEZONE;
}
