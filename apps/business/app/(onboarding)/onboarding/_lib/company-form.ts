import {
  compactNumber,
  companyRules,
  numbersFromVat,
  parseViesAddress,
  validVatDigits,
  vatPrefix,
  type CompanyRules,
  type ParsedAddress,
} from "@/lib/onboarding/company-ids";
import { compactVat, validateStep, type CompanyData, type StoredCompany } from "./step-data";

/**
 * The company step's form: its values as the inputs hold them, what follows
 * the country (labels, the VAT prefix, which numbers the VAT number holds),
 * the messages the server's schema gives, and the VIES badge. Pure, so the
 * form shows exactly what the server checks.
 */
export type CompanyFormValues = CompanyData;

/** A company's registered address starts in the Netherlands, OpenBookings' first market. */
const DEFAULT_COUNTRY = "NL";

export function emptyCompanyForm(): CompanyFormValues {
  return companyFormValues({});
}

export function companyFormValues(stored: StoredCompany): CompanyFormValues {
  const address = stored.registeredAddress ?? {};
  const country = address.countryCode || DEFAULT_COUNTRY;
  const values: CompanyFormValues = {
    legalName: stored.legalName ?? "",
    vatNumber: stored.vatNumber ?? "",
    registrationNumber: stored.registrationNumber ?? "",
    tin: stored.tin ?? "",
    // Empty while it's the company's own country: the form shows the select only for another.
    tinCountry: stored.tinCountry && stored.tinCountry !== country ? stored.tinCountry : "",
    registrationCourt: stored.registrationCourt ?? "",
    registeredAddress: {
      line1: address.line1 ?? "",
      postalCode: address.postalCode ?? "",
      city: address.city ?? "",
      countryCode: country,
    },
    fullName: stored.fullName ?? "",
    roleTitle: stored.roleTitle ?? "",
  };
  // Numbers the VAT number holds are shown as it holds them, also for a draft saved before.
  const rules = formRules(values);
  const fromVat = numbersFromVat(rules, values.vatNumber);
  if (rules.registration.kind === "from-vat" && fromVat.registrationNumber) values.registrationNumber = fromVat.registrationNumber;
  if (rules.tin.kind === "from-vat" && fromVat.tin) values.tin = fromVat.tin;
  if (rules.tin.kind === "usually-from-vat" && !values.tin.trim() && fromVat.tin) values.tin = fromVat.tin;
  return values;
}

/** The rules the form follows for its values. */
export function formRules(values: Pick<CompanyFormValues, "registeredAddress" | "tinCountry">): CompanyRules {
  return companyRules(values.registeredAddress.countryCode, values.tinCountry);
}

/** The VAT input's text: the number without the prefix the chip shows. */
export function vatInputText(vatNumber: string, countryCode: string): string {
  const prefix = vatPrefix(countryCode);
  const vat = compactVat(vatNumber);
  return vat.startsWith(prefix) ? vat.slice(prefix.length) : vatNumber;
}

/**
 * The VAT number for what the host typed after the prefix chip. A pasted
 * number with its prefix (or GR for Greece) keeps the prefix once.
 */
export function vatFromInput(text: string, countryCode: string): string {
  const prefix = vatPrefix(countryCode);
  const compact = compactVat(text);
  if (!compact) return "";
  if (compact.startsWith(prefix)) return compact;
  if (countryCode === "GR" && compact.startsWith("GR")) return `EL${compact.slice(2)}`;
  return `${prefix}${compact}`;
}

/**
 * The values after a new VAT number or country: numbers the VAT number holds
 * follow it, a prefilled TIN that was the old VAT number's follows the new
 * one, and typed text stays.
 */
export function withNumbersFromVat(previous: CompanyFormValues, next: CompanyFormValues): CompanyFormValues {
  const rules = formRules(next);
  const fromVat = numbersFromVat(rules, next.vatNumber);
  const before = numbersFromVat(formRules(previous), previous.vatNumber);
  const result = { ...next };
  if (rules.registration.kind === "from-vat") result.registrationNumber = fromVat.registrationNumber ?? "";
  else if (before.registrationNumber !== null && next.registrationNumber === before.registrationNumber) {
    result.registrationNumber = ""; // the old country's derived number doesn't fit
  }
  if (rules.tin.kind === "from-vat") result.tin = fromVat.tin ?? "";
  else if (before.tin !== null && compactNumber(next.tin) === compactNumber(before.tin)) {
    result.tin = rules.tin.kind === "usually-from-vat" ? (fromVat.tin ?? "") : "";
  } else if (rules.tin.kind === "usually-from-vat" && !next.tin.trim() && fromVat.tin) {
    result.tin = fromVat.tin;
  }
  return result;
}

/** "KvK number" and "RSIN" in the Netherlands, "Enterprise number" in Belgium, …: the labels the form shows. */
export function companyLabels(countryCode: string): { registrationNumber: string; tin: string } {
  const rules = companyRules(countryCode);
  const tin = rules.tin.label;
  const registration = rules.registration.kind === "same-as-tin" ? tin : rules.registration.label;
  return { registrationNumber: registration, tin };
}

/** One message per field (dotted keys, as the server's fieldErrors), or {} when the step is complete. */
export function companyFormErrors(values: CompanyFormValues): Record<string, string> {
  const result = validateStep("company", values);
  return result.ok ? {} : result.fieldErrors;
}

/**
 * Warnings that don't block: a TIN that is usually the VAT number's but isn't
 * here (a fiscal unity or VAT group is a real reason).
 */
export function companyFormWarnings(values: CompanyFormValues): Record<string, string> {
  const rules = formRules(values);
  if (rules.tin.kind !== "usually-from-vat") return {};
  const digits = validVatDigits(rules, values.vatNumber);
  const tin = compactNumber(values.tin);
  if (digits === null || !tin || rules.tin.check(values.tin) !== "ok") return {};
  return tin.startsWith(compactNumber(rules.tin.fromVat(digits))) ? {} : { tin: rules.tin.mismatchWarning };
}

/** What VIES knows about the company, for filling in the form. */
export type ViesFill = { name: string | null; address: ParsedAddress | null };

export function viesFill(vies: { name?: string | null; address?: string | null } | null | undefined, countryCode: string): ViesFill {
  return { name: vies?.name?.trim() || null, address: parseViesAddress(vies?.address, countryCode) };
}

/**
 * The form after a verified VIES answer: the legal name and address filled in
 * from VIES where they are empty. Never over the host's text, never a locked field.
 */
export function fillFromVies(values: CompanyFormValues, fill: ViesFill, opts: { locked: boolean }): CompanyFormValues {
  const next = { ...values, registeredAddress: { ...values.registeredAddress } };
  if (fill.name && !opts.locked && !values.legalName.trim()) next.legalName = fill.name;
  const a = values.registeredAddress;
  if (fill.address && !a.line1.trim() && !a.postalCode.trim() && !a.city.trim()) {
    next.registeredAddress = { ...a, ...fill.address };
  }
  return next;
}

/** Which fields still hold what VIES gave: they carry the "from VIES" mark until the host changes them. */
export function viesMarks(values: CompanyFormValues, fill: ViesFill): { legalName: boolean; address: boolean } {
  const a = values.registeredAddress;
  return {
    legalName: !!fill.name && values.legalName === fill.name,
    address:
      !!fill.address &&
      a.line1 === fill.address.line1 &&
      a.postalCode === fill.address.postalCode &&
      a.city === fill.address.city,
  };
}

/**
 * The form without what VIES filled in for an earlier VAT number: fields that
 * still hold `fill` are emptied, so the next answer can fill them. The host's
 * own text stays, and so does a locked field.
 */
export function withoutViesFill(values: CompanyFormValues, fill: ViesFill, opts: { locked: boolean }): CompanyFormValues {
  const marks = viesMarks(values, fill);
  if (!marks.address && !(marks.legalName && !opts.locked)) return values;
  return {
    ...values,
    legalName: marks.legalName && !opts.locked ? "" : values.legalName,
    registeredAddress: marks.address
      ? { line1: "", postalCode: "", city: "", countryCode: values.registeredAddress.countryCode }
      : values.registeredAddress,
  };
}

/**
 * The form after the VAT number changes: what VIES filled in for the old
 * number is cleared (withoutViesFill), and numbers follow the new one.
 */
export function withVatNumber(
  values: CompanyFormValues,
  vatNumber: string,
  fill: ViesFill,
  opts: { locked: boolean },
): CompanyFormValues {
  if (compactVat(vatNumber) === compactVat(values.vatNumber)) return { ...values, vatNumber };
  return withNumbersFromVat(values, { ...withoutViesFill(values, fill, opts), vatNumber });
}

/**
 * The form after the country changes: the VAT number keeps its digits under
 * the new prefix, what VIES filled in for the old number is cleared (it was
 * about another company; a locked field stays), and numbers follow the new
 * country.
 */
export function withCountry(
  values: CompanyFormValues,
  countryCode: string,
  fill: ViesFill,
  opts: { locked: boolean },
): CompanyFormValues {
  const digits = vatInputText(values.vatNumber, values.registeredAddress.countryCode);
  const cleared = withoutViesFill(values, fill, opts);
  const next: CompanyFormValues = {
    ...cleared,
    vatNumber: digits ? vatFromInput(digits, countryCode) : "",
    tinCountry: values.tinCountry === countryCode ? "" : values.tinCountry,
    registeredAddress: { ...cleared.registeredAddress, countryCode },
  };
  return withNumbersFromVat(values, next);
}

export type ViesStatus = "verified" | "invalid" | "unavailable" | "not_configured";

/** What the VAT field shows after a VIES check. Only `invalid` blocks Continue (Q2). */
export function viesBadge(
  status: ViesStatus | null,
): { kind: "verified"; text: string } | { kind: "invalid"; text: string } | null {
  if (status === "verified") return { kind: "verified", text: "✓ VIES" };
  if (status === "invalid") return { kind: "invalid", text: "VIES doesn't know this VAT number." };
  return null;
}

/**
 * Whether the form below the VAT number shows: once VIES answered, or when
 * the host already typed more (a returning host). Numbers the VAT number
 * fills in don't count.
 */
export function showsRestOfForm(values: CompanyFormValues, viesAnswered: boolean): boolean {
  if (viesAnswered) return true;
  const rules = formRules(values);
  const prefill = numbersFromVat(rules, values.vatNumber).tin;
  const a = values.registeredAddress;
  const typed = [values.legalName, values.registrationCourt, a.line1, a.postalCode, a.city, values.fullName, values.roleTitle];
  if (rules.registration.kind === "typed") typed.push(values.registrationNumber);
  if (rules.tin.kind === "typed" || (rules.tin.kind === "usually-from-vat" && compactNumber(values.tin) !== (prefill ?? ""))) {
    typed.push(values.tin);
  }
  return typed.some((v) => v.trim() !== "");
}
