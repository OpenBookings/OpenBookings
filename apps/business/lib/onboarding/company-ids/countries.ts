import { BRAND_NAME } from "@openbookings/site-config";
import { elfproef, hungarianTaxBase, ico, irishTaxReference, luhn, mod11TwoStage } from "./checksums";
import type { Check, CompanyRules, FromVat, Typed } from "./types";

/**
 * The company numbers of each EU country: which one is the registration
 * number, which one the tax identification number (TIN) DAC7 reports, and
 * which of them the VAT number already holds.
 *
 * Facts and sources: OECD TIN sheets (entity sections), the national
 * registers, and live VIES tests on 13 December 2026. Where an algorithm
 * isn't published or couldn't be confirmed, the number is checked for its
 * format only, as noted on the rule.
 */

/** What hosts type between groups: spaces, dots, dashes and slashes. */
export function compactNumber(v: string): string {
  return v.replace(/[\s.\-/]/g, "").toUpperCase();
}

const DAC7 = `DAC7, an EU rule, has us report what your company earns through ${BRAND_NAME} to the tax office once a year, with this number.`;

/** A number of `min`–`max` digits, with a check digit when `checksum` is given. */
function digits(opts: {
  label: string;
  example: string;
  min: number;
  max?: number;
  formatMessage: string;
  checksum?: (d: string) => boolean;
}): Typed {
  const max = opts.max ?? opts.min;
  return {
    kind: "typed",
    label: opts.label,
    example: opts.example,
    formatMessage: opts.formatMessage,
    normalize: compactNumber,
    check(v) {
      const d = compactNumber(v);
      if (!/^\d+$/.test(d) || d.length < opts.min || d.length > max || /^0+$/.test(d)) return "format";
      return opts.checksum && !opts.checksum(d) ? "checksum" : "ok";
    },
  };
}

/** A number of a fixed pattern, compacted (or rewritten by `normalize`) before the test. Format only. */
function pattern(opts: {
  label: string;
  example: string;
  test: RegExp;
  formatMessage: string;
  normalize?: (v: string) => string;
}): Typed {
  const normalize = opts.normalize ?? compactNumber;
  return {
    kind: "typed",
    label: opts.label,
    example: opts.example,
    formatMessage: opts.formatMessage,
    normalize,
    check: (v) => (opts.test.test(normalize(v)) ? "ok" : "format"),
  };
}

/** The whole VAT number after the prefix. */
function vatItself(label: string, display: (v: string) => string = (v) => v): FromVat {
  return { kind: "from-vat", label, fromVat: (v) => compactNumber(v), display };
}

/** "123456789" in groups: groups(3, 3, 3) → "123 456 789". */
const groups =
  (sep: string, ...sizes: number[]) =>
  (v: string) => {
    const parts: string[] = [];
    let at = 0;
    for (const size of sizes) {
      if (at >= v.length) break;
      parts.push(v.slice(at, at + size));
      at += size;
    }
    if (at < v.length) parts.push(v.slice(at));
    return parts.join(sep);
  };

/** Germany: HRA, HRB, GnR, PR or VR, the number, and an optional suffix ("HRB 12345 B"). */
const DE_REGISTER = /^(HRA|HRB|GNR|PR|VR)\s*(\d{1,6})\s*([A-Z]{1,3})?$/i;
function germanRegisterNumber(v: string): string {
  const m = DE_REGISTER.exec(v.trim().replace(/\s+/g, " "));
  if (!m) return v.trim().replace(/\s+/g, " ");
  const prefix = m[1]!.toUpperCase() === "GNR" ? "GnR" : m[1]!.toUpperCase();
  return `${prefix} ${m[2]}${m[3] ? ` ${m[3].toUpperCase()}` : ""}`;
}

/** Germany's tax number for DAC7: the W-IdNr (DE + 9 digits + "-" + 5 digits) or a Steuernummer (10–13 digits). */
function germanTin(v: string): string {
  const compact = v.replace(/[\s.\-/]/g, "").toUpperCase();
  const widnr = /^DE(\d{9})(\d{5})$/.exec(compact);
  return widnr ? `DE${widnr[1]}-${widnr[2]}` : compact;
}

/** Austria: "FN 122119m": optional FN, up to 6 digits and a check letter. */
function austrianFn(v: string): string {
  const m = /^(?:FN)?\s*(\d{1,6})\s*([A-Z])$/i.exec(v.trim());
  return m ? `FN ${m[1]}${m[2]!.toLowerCase()}` : v.trim();
}

/** Hungary: 12345678-1-23. */
function hungarianTin(v: string): string {
  const d = compactNumber(v);
  return /^\d{11}$/.test(d) ? `${d.slice(0, 8)}-${d[8]}-${d.slice(9)}` : v.trim();
}

/** Hungary: 01-09-123456. */
function hungarianRegistration(v: string): string {
  const d = compactNumber(v);
  return /^\d{10}$/.test(d) ? `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}` : v.trim();
}

/** Italy: REA "MI-1234567": the province, a dash, the number. */
function italianRea(v: string): string {
  const m = /^([A-Z]{2})[\s-]?(\d{1,7})$/i.exec(v.trim());
  return m ? `${m[1]!.toUpperCase()}-${m[2]}` : v.trim();
}

const ALL: CompanyRules[] = [
  {
    country: "AT",
    vatPrefix: "AT",
    vatLabel: "VAT number",
    vatFormat: /^U\d{8}$/,
    vatExample: "U12345678",
    viesSharesNameAndAddress: true,
    // The check letter's algorithm isn't published: format only.
    registration: pattern({
      label: "Firmenbuchnummer",
      example: "FN 122119m",
      test: /^FN \d{1,6}[a-z]$/,
      normalize: austrianFn,
      formatMessage: "Enter the Firmenbuchnummer: up to 6 digits and a letter, for example FN 122119m",
    }),
    // Format only: no check digit confirmed.
    tin: digits({ label: "Steuernummer", example: "12-345/6789", min: 9, formatMessage: "Enter the 9-digit Steuernummer" }),
    document: "Firmenbuch extract",
    tinHelp: `${DAC7} It's on letters from your tax office (Finanzamt).`,
  },
  {
    country: "BE",
    vatPrefix: "BE",
    vatLabel: "VAT number",
    vatFormat: /^[01]\d{9}$/,
    vatExample: "0123456749",
    viesSharesNameAndAddress: true,
    registration: vatItself("Enterprise number", groups(".", 4, 3, 3)),
    tin: vatItself("Enterprise number", groups(".", 4, 3, 3)),
    document: "Crossroads Bank for Enterprises entry",
    tinHelp: `${DAC7} For a Belgian company it's the enterprise number.`,
  },
  {
    country: "BG",
    vatPrefix: "BG",
    vatLabel: "VAT number",
    vatFormat: /^\d{9}$/,
    vatExample: "123456789",
    viesSharesNameAndAddress: true,
    registration: vatItself("UIC (ЕИК)"),
    tin: vatItself("UIC (ЕИК)"),
    document: "Commercial Register entry",
    tinHelp: `${DAC7} For a Bulgarian company it's the UIC (ЕИК).`,
  },
  {
    country: "CY",
    vatPrefix: "CY",
    vatLabel: "VAT number",
    vatFormat: /^\d{8}[A-Z]$/,
    vatExample: "12345678X",
    viesSharesNameAndAddress: false,
    registration: pattern({
      label: "Registration number",
      example: "HE 123456",
      test: /^HE\d{1,6}$/,
      formatMessage: "Enter the registration number: HE and up to 6 digits",
    }),
    // Format only: the check letter's algorithm couldn't be confirmed.
    tin: pattern({
      label: "TIC",
      example: "12345678X",
      test: /^\d{8}[A-Z]$/,
      formatMessage: "Enter the TIC: 8 digits and a letter",
    }),
    document: "certificate of incorporation",
    tinHelp: `${DAC7} It's on your Tax Department registration.`,
  },
  {
    country: "CZ",
    vatPrefix: "CZ",
    vatLabel: "VAT number",
    // A company's DIČ is CZ and its 8-digit IČO; 9 and 10 digits are people's.
    vatFormat: /^\d{8}$/,
    vatExample: "12345679",
    viesSharesNameAndAddress: true,
    registration: vatItself("IČO"),
    tin: vatItself("IČO"),
    document: "Commercial Register extract",
    tinHelp: `${DAC7} For a Czech company it's the IČO.`,
  },
  {
    country: "DE",
    vatPrefix: "DE",
    vatLabel: "VAT number (USt-IdNr.)",
    vatFormat: /^\d{9}$/,
    vatExample: "123456788",
    viesSharesNameAndAddress: false,
    // No check digit on the register number: format only.
    registration: {
      ...pattern({
        label: "Handelsregister",
        example: "HRB 245871",
        test: /^(HRA|HRB|GnR|PR|VR) \d{1,6}( [A-Z]{1,3})?$/,
        normalize: germanRegisterNumber,
        formatMessage: "Enter the register number, for example HRB 245871",
      }),
      court: { label: "Registergericht", example: "Amtsgericht München" },
    },
    // Format only: the Steuernummer's check digit differs per Land.
    tin: pattern({
      label: "W-IdNr. or Steuernummer",
      example: "DE123456788-00001",
      test: /^(DE\d{9}-\d{5}|\d{10,13})$/,
      normalize: germanTin,
      formatMessage: "Enter the W-IdNr. (DE, 9 digits, dash, 5 digits) or the Steuernummer (10 to 13 digits)",
    }),
    document: "Handelsregister extract",
    tinHelp: `${DAC7} The German tax office (BZSt) asks for the W-IdNr. first; without one, give the Steuernummer.`,
  },
  {
    country: "DK",
    vatPrefix: "DK",
    vatLabel: "VAT number",
    vatFormat: /^\d{8}$/,
    vatExample: "12345678",
    viesSharesNameAndAddress: true,
    registration: vatItself("CVR number"),
    tin: vatItself("CVR number"),
    document: "CVR entry",
    tinHelp: `${DAC7} For a Danish company it's the CVR number.`,
  },
  {
    country: "EE",
    vatPrefix: "EE",
    vatLabel: "VAT number",
    vatFormat: /^\d{9}$/,
    vatExample: "123456789",
    viesSharesNameAndAddress: true,
    registration: { kind: "same-as-tin" },
    tin: digits({
      label: "Registry code",
      example: "12345678",
      min: 8,
      formatMessage: "Enter the 8-digit registry code",
      checksum: mod11TwoStage,
    }),
    document: "e-Business Register entry",
    tinHelp: `${DAC7} For an Estonian company it's the registry code (registrikood).`,
  },
  {
    country: "GR",
    vatPrefix: "EL",
    vatLabel: "VAT number",
    vatFormat: /^\d{9}$/,
    vatExample: "123456783",
    viesSharesNameAndAddress: true,
    // No check digit confirmed for the GEMI number: format only.
    registration: digits({
      label: "GEMI number (ΓΕΜΗ)",
      example: "123456789000",
      min: 9,
      max: 13,
      formatMessage: "Enter the GEMI number: 9 to 13 digits",
    }),
    tin: vatItself("AFM (ΑΦΜ)"),
    document: "GEMI entry",
    tinHelp: `${DAC7} For a Greek company it's the AFM (ΑΦΜ).`,
  },
  {
    country: "ES",
    vatPrefix: "ES",
    vatLabel: "VAT number",
    vatFormat: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
    vatExample: "B12345678",
    viesSharesNameAndAddress: false,
    registration: vatItself("NIF"),
    tin: vatItself("NIF"),
    document: "NIF card",
    tinHelp: `${DAC7} For a Spanish company it's the NIF.`,
  },
  {
    country: "FI",
    vatPrefix: "FI",
    vatLabel: "VAT number",
    vatFormat: /^\d{8}$/,
    vatExample: "12345671",
    viesSharesNameAndAddress: true,
    registration: vatItself("Business ID (Y-tunnus)", groups("-", 7, 1)),
    tin: vatItself("Business ID (Y-tunnus)", groups("-", 7, 1)),
    document: "Trade Register extract",
    tinHelp: `${DAC7} For a Finnish company it's the Business ID (Y-tunnus).`,
  },
  {
    country: "FR",
    vatPrefix: "FR",
    vatLabel: "VAT number",
    vatFormat: /^[0-9A-HJ-NP-Z]{2}\d{9}$/,
    vatExample: "12345678901",
    viesSharesNameAndAddress: true,
    registration: { kind: "from-vat", label: "SIREN", fromVat: (v) => compactNumber(v).slice(-9), display: groups(" ", 3, 3, 3) },
    tin: { kind: "from-vat", label: "SIREN", fromVat: (v) => compactNumber(v).slice(-9), display: groups(" ", 3, 3, 3) },
    document: "Kbis extract",
    tinHelp: `${DAC7} For a French company it's the SIREN.`,
  },
  {
    country: "HR",
    vatPrefix: "HR",
    vatLabel: "VAT number",
    vatFormat: /^\d{11}$/,
    vatExample: "12345678903",
    viesSharesNameAndAddress: true,
    // No check digit confirmed for the MBS: format only.
    registration: digits({
      label: "MBS (court register number)",
      example: "080123456",
      min: 8,
      max: 9,
      formatMessage: "Enter the MBS: 8 or 9 digits",
    }),
    tin: vatItself("OIB"),
    document: "court register extract",
    tinHelp: `${DAC7} For a Croatian company it's the OIB.`,
  },
  {
    country: "HU",
    vatPrefix: "HU",
    vatLabel: "VAT number",
    vatFormat: /^\d{8}$/,
    vatExample: "12345676",
    viesSharesNameAndAddress: true,
    // No check digit confirmed for the cégjegyzékszám: format only.
    registration: pattern({
      label: "Company registration number (cégjegyzékszám)",
      example: "01-09-123456",
      test: /^\d{2}-\d{2}-\d{6}$/,
      normalize: hungarianRegistration,
      formatMessage: "Enter the company registration number, for example 01-09-123456",
    }),
    tin: {
      kind: "usually-from-vat",
      label: "Tax number (adószám)",
      example: "12345676-2-41",
      fromVat: (v) => compactNumber(v).slice(0, 8),
      differsNote: "The first 8 digits are your VAT number. Add the last 3.",
      mismatchWarning: "The first 8 digits aren't your VAT number. Check them, unless your company is in a VAT group.",
      formatMessage: "Enter the 11-digit tax number, for example 12345676-2-41",
      normalize: hungarianTin,
      // The check digit covers the first 8 digits; the other 3 (VAT code and county) are format only.
      check(v) {
        const d = compactNumber(v);
        if (!/^\d{11}$/.test(d)) return "format";
        return hungarianTaxBase(d.slice(0, 8)) ? "ok" : "checksum";
      },
    },
    document: "tax registration certificate",
    tinHelp: `${DAC7} It's your full adószám: the VAT number's 8 digits and 3 more.`,
  },
  {
    country: "IE",
    vatPrefix: "IE",
    vatLabel: "VAT number",
    vatFormat: /^(\d{7}[A-W][A-IW]?|\d[A-Z+*]\d{5}[A-W])$/,
    vatExample: "1234567T",
    viesSharesNameAndAddress: true,
    // No check digit on the CRO number: format only.
    registration: digits({
      label: "CRO number",
      example: "123456",
      min: 1,
      max: 7,
      formatMessage: "Enter the CRO number: up to 7 digits",
    }),
    tin: {
      kind: "usually-from-vat",
      label: "Tax reference number (TRN)",
      example: "1234567T",
      fromVat: (v) => compactNumber(v),
      differsNote: "From your VAT number. Different in a VAT group.",
      mismatchWarning: "This isn't the number in your VAT number. Check it, unless your company is in a VAT group.",
      formatMessage: "Enter the tax reference number: 7 digits and 1 or 2 letters",
      normalize: compactNumber,
      check(v) {
        const d = compactNumber(v);
        if (!/^(\d{7}[A-Z]{1,2}|\d[A-Z+*]\d{5}[A-Z])$/.test(d)) return "format";
        return irishTaxReference(d) ? "ok" : "checksum";
      },
    },
    document: "Revenue registration",
    tinHelp: `${DAC7} For an Irish company it's usually the VAT number without IE.`,
  },
  {
    country: "IT",
    vatPrefix: "IT",
    vatLabel: "VAT number",
    vatFormat: /^\d{11}$/,
    vatExample: "01234567897",
    viesSharesNameAndAddress: true,
    // No check digit on the REA number: format only.
    registration: pattern({
      label: "REA number",
      example: "MI-1234567",
      test: /^[A-Z]{2}-\d{1,7}$/,
      normalize: italianRea,
      formatMessage: "Enter the REA number: the province and up to 7 digits, for example MI-1234567",
    }),
    tin: {
      kind: "usually-from-vat",
      label: "Codice fiscale",
      example: "01234567897",
      fromVat: (v) => compactNumber(v),
      differsNote: "From your VAT number. Different for some older companies.",
      mismatchWarning: "This isn't the number in your VAT number. Check it against your visura.",
      formatMessage: "Enter the 11-digit codice fiscale",
      normalize: compactNumber,
      check(v) {
        const d = compactNumber(v);
        if (!/^\d{11}$/.test(d) || /^0+$/.test(d)) return "format";
        return luhn(d) ? "ok" : "checksum";
      },
    },
    document: "company register extract (visura)",
    tinHelp: `${DAC7} For an Italian company it's usually the partita IVA.`,
  },
  {
    country: "LV",
    vatPrefix: "LV",
    vatLabel: "VAT number",
    vatFormat: /^\d{11}$/,
    vatExample: "40003012345",
    viesSharesNameAndAddress: true,
    registration: vatItself("Registration number"),
    tin: vatItself("Registration number"),
    document: "Register of Enterprises entry",
    tinHelp: `${DAC7} For a Latvian company it's the registration number.`,
  },
  {
    country: "LT",
    vatPrefix: "LT",
    vatLabel: "VAT number",
    vatFormat: /^(\d{9}|\d{12})$/,
    vatExample: "123456715",
    viesSharesNameAndAddress: true,
    registration: { kind: "same-as-tin" },
    tin: digits({
      label: "Company code",
      example: "123456786",
      min: 9,
      formatMessage: "Enter the 9-digit company code",
      checksum: mod11TwoStage,
    }),
    document: "Register of Legal Entities extract",
    tinHelp: `${DAC7} For a Lithuanian company it's the company code (juridinio asmens kodas).`,
  },
  {
    country: "LU",
    vatPrefix: "LU",
    vatLabel: "VAT number",
    vatFormat: /^\d{8}$/,
    vatExample: "12345613",
    viesSharesNameAndAddress: true,
    registration: pattern({
      label: "RCS number",
      example: "B123456",
      test: /^B\d{1,6}$/,
      formatMessage: "Enter the RCS number: B and up to 6 digits",
    }),
    // Format only: the OECD sheet names a mod 11, but it couldn't be confirmed for companies.
    tin: digits({ label: "Matricule", example: "20012345678", min: 11, formatMessage: "Enter the 11-digit matricule" }),
    document: "RCS extract",
    tinHelp: `${DAC7} It's the company's national identification number (matricule).`,
  },
  {
    country: "MT",
    vatPrefix: "MT",
    vatLabel: "VAT number",
    vatFormat: /^\d{8}$/,
    vatExample: "12345634",
    viesSharesNameAndAddress: false,
    registration: pattern({
      label: "Company number",
      example: "C 12345",
      test: /^C\d{1,6}$/,
      formatMessage: "Enter the company number: C and up to 6 digits",
    }),
    // Format only: no check digit confirmed.
    tin: digits({ label: "TIN", example: "123456789", min: 9, formatMessage: "Enter the 9-digit TIN" }),
    document: "Business Registry extract",
    tinHelp: `${DAC7} It's the tax number the Commissioner for Revenue gave your company.`,
  },
  {
    country: "NL",
    vatPrefix: "NL",
    vatLabel: "VAT number",
    vatFormat: /^\d{9}B\d{2}$/,
    vatExample: "859371244B01",
    viesSharesNameAndAddress: true,
    // No check digit on the KvK number.
    registration: digits({ label: "KvK number", example: "71920384", min: 8, formatMessage: "Enter the 8-digit KvK number" }),
    tin: {
      kind: "usually-from-vat",
      label: "RSIN",
      example: "123456782",
      fromVat: (v) => compactNumber(v).slice(0, 9),
      differsNote: "From your VAT number. Different in a fiscal unity.",
      mismatchWarning: "This isn't the RSIN in your VAT number. Check it, unless your company is in a fiscal unity.",
      formatMessage: "Enter the 9-digit RSIN",
      normalize: compactNumber,
      check(v) {
        const d = compactNumber(v);
        if (!/^\d{9}$/.test(d) || /^0+$/.test(d)) return "format";
        return elfproef(d) ? "ok" : "checksum";
      },
    },
    document: "KvK extract",
    tinHelp: `${DAC7} For a Dutch company it's the RSIN. It's on your KvK extract.`,
  },
  {
    country: "PL",
    vatPrefix: "PL",
    vatLabel: "VAT number",
    vatFormat: /^\d{10}$/,
    vatExample: "1234567890",
    viesSharesNameAndAddress: true,
    // No check digit on the KRS number: format only.
    registration: digits({
      label: "KRS number",
      example: "0000123456",
      min: 10,
      formatMessage: "Enter the 10-digit KRS number, with its leading zeros",
    }),
    tin: vatItself("NIP"),
    document: "KRS extract",
    tinHelp: `${DAC7} For a Polish company it's the NIP.`,
  },
  {
    country: "PT",
    vatPrefix: "PT",
    vatLabel: "VAT number",
    vatFormat: /^\d{9}$/,
    vatExample: "512345678",
    viesSharesNameAndAddress: true,
    registration: vatItself("NIPC"),
    tin: vatItself("NIPC"),
    document: "certidão permanente",
    tinHelp: `${DAC7} For a Portuguese company it's the NIPC.`,
  },
  {
    country: "RO",
    vatPrefix: "RO",
    vatLabel: "VAT number",
    vatFormat: /^[1-9]\d{1,9}$/,
    vatExample: "12345678",
    viesSharesNameAndAddress: true,
    // The format changed in 2024 (J40/1234/2005 became J2024012345000); format only.
    registration: pattern({
      label: "Trade Register number",
      example: "J40/1234/2005",
      test: /^J[0-9/]{4,19}$/,
      normalize: (v) => v.replace(/\s/g, "").toUpperCase(),
      formatMessage: "Enter the Trade Register number, for example J40/1234/2005",
    }),
    tin: vatItself("CUI"),
    document: "Trade Register certificate",
    tinHelp: `${DAC7} For a Romanian company it's the CUI.`,
  },
  {
    country: "SE",
    vatPrefix: "SE",
    vatLabel: "VAT number",
    vatFormat: /^\d{10}01$/,
    vatExample: "556677889901",
    viesSharesNameAndAddress: true,
    registration: { kind: "from-vat", label: "Organisationsnummer", fromVat: (v) => compactNumber(v).slice(0, 10), display: groups("-", 6, 4) },
    tin: { kind: "from-vat", label: "Organisationsnummer", fromVat: (v) => compactNumber(v).slice(0, 10), display: groups("-", 6, 4) },
    document: "Bolagsverket registration",
    tinHelp: `${DAC7} For a Swedish company it's the organisationsnummer.`,
  },
  {
    country: "SI",
    vatPrefix: "SI",
    vatLabel: "VAT number",
    vatFormat: /^[1-9]\d{7}$/,
    vatExample: "12345679",
    viesSharesNameAndAddress: true,
    // Format only: the mod 11 for 7 and 10 digits couldn't be confirmed.
    registration: {
      ...digits({
        label: "Matična številka",
        example: "1234567000",
        min: 7,
        max: 10,
        formatMessage: "Enter the matična številka: 7 or 10 digits",
      }),
      check(v: string): Check {
        const d = compactNumber(v);
        return /^\d{7}(\d{3})?$/.test(d) && !/^0+$/.test(d) ? "ok" : "format";
      },
    },
    tin: vatItself("Tax number (davčna številka)"),
    document: "AJPES entry",
    tinHelp: `${DAC7} For a Slovenian company it's the davčna številka.`,
  },
  {
    country: "SK",
    vatPrefix: "SK",
    vatLabel: "VAT number",
    vatFormat: /^[1-9]\d{9}$/,
    vatExample: "1234567890",
    viesSharesNameAndAddress: true,
    registration: digits({
      label: "IČO",
      example: "12345679",
      min: 8,
      formatMessage: "Enter the 8-digit IČO",
      checksum: ico,
    }),
    tin: vatItself("DIČ"),
    document: "Business Register extract",
    tinHelp: `${DAC7} For a Slovak company it's the DIČ.`,
  },
];

export const COUNTRY_RULES: ReadonlyMap<string, CompanyRules> = new Map(ALL.map((r) => [r.country, r]));

/** For a country without rules (never an EU one): both numbers typed, any single line. */
export function genericRules(country: string): CompanyRules {
  const any = (label: string): Typed => ({
    kind: "typed",
    label,
    example: "",
    formatMessage: `Enter the ${label.toLowerCase()}`,
    normalize: (v) => v.trim(),
    check: (v) => (compactNumber(v).length >= 2 ? "ok" : "format"),
  });
  return {
    country,
    vatPrefix: country,
    vatLabel: "VAT number",
    vatFormat: /^[A-Z0-9+*]{2,12}$/,
    vatExample: "123456789",
    viesSharesNameAndAddress: true,
    registration: any("Company registration number"),
    tin: any("Tax identification number"),
    document: "company register extract",
    tinHelp: DAC7,
  };
}
