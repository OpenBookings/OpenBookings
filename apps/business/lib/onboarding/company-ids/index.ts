import { COUNTRY_RULES, compactNumber, genericRules } from "./countries";
import type { CompanyRules, Typed } from "./types";

/**
 * The company numbers of each EU country, for the onboarding company step and
 * the billing details: their local names, which ones the VAT number holds,
 * and how a typed one is checked. Pure, with no imports outside this folder,
 * so the forms show the same messages the server gives.
 */
export type { Check, CompanyRules, FromVat, RegistrationRule, TinRule, Typed } from "./types";
export { compactNumber } from "./countries";

/** The VAT prefix tax offices and VIES use for a country (Greece is `EL`, not `GR`). */
export function vatPrefix(countryCode: string): string {
  return countryCode === "GR" ? "EL" : countryCode;
}

/** A tax number issued by a country other than the company's: any single line, at least 2 characters. */
const FOREIGN_TIN: Typed = {
  kind: "typed",
  label: "Tax identification number",
  example: "",
  formatMessage: "Enter the tax identification number",
  normalize: (v) => v.trim().replace(/\s+/g, " ").toUpperCase(),
  check: (v) => (compactNumber(v).length >= 2 ? "ok" : "format"),
};

/**
 * The rules for a company registered in `country`. With `tinCountry`, the
 * country that issued the tax number when it isn't `country` (DAC7 asks
 * which): that number is then typed and taken as given, and in Estonia and
 * Lithuania the registration number gets a field of its own.
 */
export function companyRules(country: string, tinCountry?: string | null): CompanyRules {
  const code = (country ?? "").trim().toUpperCase();
  const base = COUNTRY_RULES.get(code) ?? genericRules(code);
  const issuer = (tinCountry ?? "").trim().toUpperCase();
  if (!issuer || issuer === code) return base;
  return {
    ...base,
    registration: base.registration.kind === "same-as-tin" && base.tin.kind === "typed" ? base.tin : base.registration,
    tin: FOREIGN_TIN,
  };
}

/** "This number doesn't add up. Check it against your KvK extract." */
export function checksumMessage(rules: CompanyRules): string {
  return `This number doesn't add up. Check it against your ${rules.document}.`;
}

/**
 * A VAT id's general shape, before the country's own: a 2-letter prefix and
 * 2 to 12 letters and digits. Irish numbers of the old shape may hold + or *.
 */
export function isVatIdShape(vat: string): boolean {
  return /^[A-Z]{2}[A-Z0-9+*]{2,12}$/.test(vat);
}

/** The VAT number without spaces, dots or dashes, in upper case. */
export function compactVat(value: string): string {
  return value.replace(/[\s.\-]/g, "").toUpperCase();
}

/** The part of a VAT number after its country prefix, or null when it doesn't start with `prefix`. */
export function vatDigits(vatNumber: string, prefix: string): string | null {
  const vat = compactVat(vatNumber);
  return vat.startsWith(prefix) ? vat.slice(prefix.length) : null;
}

/**
 * The VAT number's part after the prefix, when it has the country's shape;
 * else null. Numbers taken from the VAT number are only derived from this.
 */
export function validVatDigits(rules: CompanyRules, vatNumber: string): string | null {
  const digits = vatDigits(vatNumber, rules.vatPrefix);
  return digits !== null && rules.vatFormat.test(digits) ? digits : null;
}

/**
 * The registration number and TIN the VAT number holds for `rules`, where it
 * holds them (null otherwise, or when the VAT number has the wrong shape).
 * For a TIN that is usually the VAT number's, the value to prefill.
 */
export function numbersFromVat(
  rules: CompanyRules,
  vatNumber: string,
): { registrationNumber: string | null; tin: string | null } {
  const digits = validVatDigits(rules, vatNumber);
  if (digits === null) return { registrationNumber: null, tin: null };
  return {
    registrationNumber: rules.registration.kind === "from-vat" ? rules.registration.fromVat(digits) : null,
    tin: rules.tin.kind === "from-vat" || rules.tin.kind === "usually-from-vat" ? rules.tin.fromVat(digits) : null,
  };
}

export { parseViesAddress, type ParsedAddress } from "./vies-address";
