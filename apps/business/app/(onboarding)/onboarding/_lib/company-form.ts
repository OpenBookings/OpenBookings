import { validateStep, type CompanyData, type StoredCompany } from "./step-data";

/**
 * The company step's form: its values as the inputs hold them, the labels
 * that depend on the country (P5), the messages the server's schema gives,
 * and the VIES badge. Pure, so the form shows exactly what the server checks.
 */
export type CompanyFormValues = CompanyData;

/** A company's registered address starts in the Netherlands, OpenBookings' first market. */
const DEFAULT_COUNTRY = "NL";

export function emptyCompanyForm(): CompanyFormValues {
  return companyFormValues({});
}

export function companyFormValues(stored: StoredCompany): CompanyFormValues {
  const address = stored.registeredAddress ?? {};
  return {
    legalName: stored.legalName ?? "",
    vatNumber: stored.vatNumber ?? "",
    registrationNumber: stored.registrationNumber ?? "",
    tin: stored.tin ?? "",
    registeredAddress: {
      line1: address.line1 ?? "",
      postalCode: address.postalCode ?? "",
      city: address.city ?? "",
      countryCode: address.countryCode || DEFAULT_COUNTRY,
    },
    fullName: stored.fullName ?? "",
    roleTitle: stored.roleTitle ?? "",
  };
}

/** "KvK" and "RSIN" are Dutch; elsewhere the generic names (P5). */
export function companyLabels(countryCode: string): { registrationNumber: string; tin: string } {
  return countryCode === "NL"
    ? { registrationNumber: "KvK", tin: "RSIN" }
    : { registrationNumber: "Company registration number", tin: "Tax identification number" };
}

/** One message per field (dotted keys, as the server's fieldErrors), or {} when the step is complete. */
export function companyFormErrors(values: CompanyFormValues): Record<string, string> {
  const result = validateStep("company", values);
  return result.ok ? {} : result.fieldErrors;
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
