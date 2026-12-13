/**
 * The address VIES gives for a VAT number, split into the company form's
 * fields. VIES sends one string: lines separated by newlines (most
 * countries) or commas (Poland, Latvia), the last one usually holding the
 * postal code and the city. Pure.
 */

export type ParsedAddress = { line1: string; postalCode: string; city: string };

/** Each EU country's postal code, as it appears in VIES addresses. */
const POSTAL: Record<string, string> = {
  AT: "\\d{4}",
  BE: "\\d{4}",
  BG: "\\d{4}",
  CY: "\\d{4}",
  CZ: "\\d{3} ?\\d{2}",
  DE: "\\d{5}",
  DK: "\\d{4}",
  EE: "\\d{5}",
  GR: "\\d{3} ?\\d{2}",
  ES: "\\d{5}",
  FI: "\\d{5}",
  FR: "\\d{5}",
  HR: "\\d{5}",
  HU: "\\d{4}",
  // Eircode: routing key and unique identifier.
  IE: "[AC-FHKNPRTV-Y]\\d[\\dW] ?[0-9AC-FHKNPRTV-Y]{4}",
  IT: "\\d{5}",
  LT: "(?:LT-)?\\d{5}",
  LU: "(?:L-)?\\d{4}",
  LV: "LV-? ?\\d{4}",
  MT: "[A-Z]{3} ?\\d{4}",
  NL: "\\d{4} ?[A-Z]{2}",
  PL: "\\d{2}-\\d{3}",
  PT: "\\d{4}-\\d{3}",
  RO: "\\d{6}",
  SE: "\\d{3} ?\\d{2}",
  SI: "(?:SI-)?\\d{4}",
  SK: "\\d{3} ?\\d{2}",
};

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/** NL: VIES pads house numbers ("HERENGRACHT 00214") and drops the postcode's space ("1016BS"). */
function polish(country: string, a: ParsedAddress): ParsedAddress {
  if (country !== "NL") return a;
  return {
    line1: a.line1.replace(/(^|\s)0+(\d)/g, "$1$2"),
    postalCode: a.postalCode.replace(/^(\d{4}) ?([A-Z]{2})$/, "$1 $2"),
    city: a.city,
  };
}

/**
 * `raw` split into line1, postal code and city for a company in `country`.
 * When the postal code can't be found, the whole address goes into line1 and
 * the postal code and city stay empty, for the host to fill in. Null when
 * VIES gave no address ("---" or nothing).
 */
export function parseViesAddress(raw: string | null | undefined, country: string): ParsedAddress | null {
  const text = (raw ?? "").trim();
  if (!text || text === "---") return null;
  const code = country.toUpperCase();
  const whole: ParsedAddress = { line1: tidy(text.replace(/\s*\n\s*/g, ", ")), postalCode: "", city: "" };
  const postal = POSTAL[code];
  if (!postal) return whole;

  let lines = text.split(/\r?\n/).map(tidy).filter(Boolean);
  if (lines.length === 1) lines = lines[0]!.split(/\s*,\s*/).map(tidy).filter(Boolean);

  const before = new RegExp(`^(${postal})[\\s,]+(.+)$`, "i");
  const after = new RegExp(`^(.+?)[\\s,]+(${postal})$`, "i");
  const alone = new RegExp(`^(${postal})$`, "i");

  for (let i = lines.length - 1; i >= 1; i--) {
    const line = lines[i]!;
    let postalCode: string | null = null;
    let city: string | null = null;
    let streetEnd = i;
    let m: RegExpExecArray | null;
    if ((m = before.exec(line))) [postalCode, city] = [m[1]!, m[2]!];
    else if ((m = after.exec(line))) [city, postalCode] = [m[1]!, m[2]!];
    else if ((m = alone.exec(line)) && i >= 2) {
      // The city on the line before (Latvia's "RĪGA, LV-1010", Ireland's "DUBLIN\nD04 X1Y2").
      postalCode = m[1]!;
      city = lines[i - 1]!;
      streetEnd = i - 1;
    }
    if (postalCode === null || city === null) continue;
    // A line repeating the city before the postal line (Portugal's locality) adds nothing.
    const street = lines.slice(0, streetEnd).filter((l, j) => j === 0 || l.toLowerCase() !== city!.toLowerCase());
    if (street.length === 0) return whole;
    return polish(code, { line1: street.join(", "), postalCode: tidy(postalCode).toUpperCase(), city: tidy(city) });
  }
  return whole;
}
