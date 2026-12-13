import { z } from "zod";
import type { Queryable } from "@openbookings/db";
import { compactVatId, getBillingProfile, recordViesResult, upsertBillingProfile, type BillingProfile } from "@openbookings/billing/profiles";
import { EU_COUNTRY_CODES } from "@openbookings/billing/vat";
import { checkVatId, ViesUnavailableError } from "@openbookings/billing/vies";
import {
  checksumMessage,
  companyRules,
  isVatIdShape,
  numbersFromVat,
  validVatDigits,
  vatPrefix,
} from "@/lib/onboarding/company-ids";

/** Control characters and Unicode line/paragraph separators: nothing that could break a line on an invoice. */
const MULTILINE = /[\p{Cc}\u2028\u2029]/u;

const text = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(200)
    .refine((v) => !MULTILINE.test(v), `${label} must be a single line`);
const optional = z
  .string()
  .trim()
  .max(200)
  .refine((v) => !MULTILINE.test(v), "Must be a single line")
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** What the billing details form accepts. Country must be an EU member state; the VAT number is required. */
export const billingDetailsSchema = z
  .object({
    legalName: text("Company name"),
    addressLine1: text("Address"),
    addressLine2: optional,
    postalCode: text("Postal code").max(20),
    city: text("City"),
    countryCode: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => EU_COUNTRY_CODES.includes(v), "Choose an EU member state"),
    vatId: z
      .string()
      .trim()
      .min(1, "VAT number is required")
      .transform(compactVatId)
      // The company step's shape, so a number onboarding took (an old Irish one with + or *) saves here too.
      .refine(isVatIdShape, "Enter the VAT number with its country prefix, for example NL123456789B01"),
    /**
     * The company registration number (billing_profiles.kvk_number), which
     * guests see on the hotel page. Checked by the company step's rules for
     * the country. Where the VAT number holds it (Belgium, France, …), or it
     * is the tax number (Estonia, Lithuania), it is taken from there and the
     * form sends none.
     */
    kvkNumber: z
      .string()
      .trim()
      .max(50)
      .refine((v) => !MULTILINE.test(v), "Registration number must be a single line")
      .default(""),
    /**
     * The company's tax identification number, which DAC7 reporting needs
     * (org_profile.tin, not printed on invoices), checked by the company
     * step's rules for the country (lib/onboarding/company-ids). Where the VAT
     * number holds it (Belgium, France, …) it is taken from there and the
     * form sends none.
     */
    tin: z
      .string()
      .trim()
      .max(50)
      .refine((v) => !MULTILINE.test(v), "Tax identification number must be a single line")
      .default(""),
    /**
     * Germany: the court whose register holds the registration number
     * (org_profile.registration_court), which guests see with the number.
     * Required there, dropped for every other country.
     */
    registrationCourt: z
      .string()
      .trim()
      .max(120, "Keep the court under 120 characters")
      .refine((v) => !MULTILINE.test(v), "The court must be a single line")
      .default(""),
    /** The country that issued the TIN, when it isn't the company's (org_profile.tin_country). */
    tinCountry: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => v === "" || EU_COUNTRY_CODES.includes(v), "Choose an EU member state")
      .default(""),
    billingEmail: z.string().trim().min(1, "Billing email is required").pipe(z.email("Enter a valid email address")),
  })
  .refine((v) => v.vatId.startsWith(vatPrefix(v.countryCode)), {
    path: ["vatId"],
    message: "The VAT number must start with your country's prefix",
  })
  .superRefine((v, ctx) => {
    const rules = companyRules(v.countryCode, v.tinCountry);
    // The country's VAT format for every country, as the company step and the Overview's check use it.
    if (v.vatId.startsWith(rules.vatPrefix) && validVatDigits(rules, v.vatId) === null) {
      ctx.addIssue({ code: "custom", path: ["vatId"], message: `Check the VAT number. It looks like ${rules.vatPrefix}${rules.vatExample}` });
    }
    const registration = rules.registration;
    if (registration.kind === "typed") {
      if (!v.kvkNumber) {
        ctx.addIssue({ code: "custom", path: ["kvkNumber"], message: `${registration.label} is required` });
      } else {
        const check = registration.check(v.kvkNumber);
        if (check !== "ok") {
          ctx.addIssue({ code: "custom", path: ["kvkNumber"], message: check === "checksum" ? checksumMessage(rules) : registration.formatMessage });
        }
      }
      if (registration.court && !v.registrationCourt) {
        ctx.addIssue({ code: "custom", path: ["registrationCourt"], message: "Register court is required" });
      }
    }
    if (rules.tin.kind === "from-vat") return;
    if (!v.tin) {
      ctx.addIssue({ code: "custom", path: ["tin"], message: `${rules.tin.label} is required` });
      return;
    }
    const check = rules.tin.check(v.tin);
    if (check !== "ok") {
      ctx.addIssue({ code: "custom", path: ["tin"], message: check === "checksum" ? checksumMessage(rules) : rules.tin.formatMessage });
    }
  })
  .transform((v) => {
    const rules = companyRules(v.countryCode, v.tinCountry);
    const fromVat = numbersFromVat(rules, v.vatId);
    const tin = rules.tin.kind === "from-vat" ? fromVat.tin! : rules.tin.normalize(v.tin);
    // Never the browser's copy of a number the VAT number or the TIN holds.
    const kvkNumber =
      rules.registration.kind === "from-vat"
        ? fromVat.registrationNumber!
        : rules.registration.kind === "same-as-tin"
          ? tin
          : rules.registration.normalize(v.kvkNumber);
    const registrationCourt = rules.registration.kind === "typed" && rules.registration.court ? v.registrationCourt : null;
    return { ...v, kvkNumber, registrationCourt, tin, tinCountry: v.tinCountry || v.countryCode };
  });

export type BillingDetailsInput = z.infer<typeof billingDetailsSchema>;

/** How a VAT number check ended. */
export type VatCheckOutcome =
  | "not_needed" // Dutch hosts need no VIES result
  | "verified"
  | "invalid"
  | "unavailable" // VIES could not answer; nothing is recorded
  | "not_configured"; // no requester VAT number set, so no check was made

/** OpenBookings' own VAT number as VIES wants it, from `VIES_REQUESTER_VAT` (e.g. `NL123456789B01`). */
export function viesRequester(env: Record<string, string | undefined> = process.env): { countryCode: "NL"; vatNumber: string } | null {
  const vat = env.VIES_REQUESTER_VAT ? compactVatId(env.VIES_REQUESTER_VAT) : "";
  return /^NL[A-Z0-9]{9,12}$/.test(vat) ? { countryCode: "NL", vatNumber: vat.slice(2) } : null;
}

export type VatCheckDeps = { check?: typeof checkVatId; requester?: ReturnType<typeof viesRequester> };

/**
 * Checks the profile's VAT number against VIES and stores the answer. Dutch
 * hosts are not checked. Without a requester VAT number, or when VIES is down,
 * nothing is stored and the number simply stays "not verified yet".
 */
export async function runVatCheck(
  db: Queryable,
  profile: BillingProfile,
  deps: VatCheckDeps = {},
): Promise<VatCheckOutcome> {
  if (!profile.countryCode || !profile.vatId || profile.countryCode === "NL") return "not_needed";
  const requester = deps.requester === undefined ? viesRequester() : deps.requester;
  if (!requester) return "not_configured";
  try {
    const result = await (deps.check ?? checkVatId)(profile.vatId, { requester });
    await recordViesResult(db, profile.organizationId, result);
    return result.valid ? "verified" : "invalid";
  } catch (error) {
    if (error instanceof ViesUnavailableError) return "unavailable";
    throw error;
  }
}

/**
 * Saves the company's TIN and the country that issued it on its org_profile
 * (Q5: hosts from the old onboarding never gave one). An organisation without
 * a profile row yet gets one, named after the billing legal name.
 */
export async function storeCompanyTin(
  db: Queryable,
  organizationId: string,
  tin: string,
  legalName: string,
  tinCountry: string | null = null,
): Promise<void> {
  await db.query(
    `INSERT INTO org_profile (organization_id, legal_entity_name, tin, tin_country) VALUES ($1, $3, $2, $4)
     ON CONFLICT (organization_id) DO UPDATE SET tin = EXCLUDED.tin, tin_country = EXCLUDED.tin_country, updated_at = now()`,
    [organizationId, tin, legalName, tinCountry],
  );
}

/** Saves the form's fields, then checks the VAT number when it needs it. Returns the saved profile and how the check ended. */
export async function storeBillingDetails(
  db: Queryable,
  organizationId: string,
  input: BillingDetailsInput,
  deps: VatCheckDeps = {},
): Promise<{ profile: BillingProfile; outcome: VatCheckOutcome }> {
  const { tin, tinCountry, registrationCourt, ...fields } = input;
  const saved = await upsertBillingProfile(db, organizationId, fields);
  await storeCompanyTin(db, organizationId, tin, input.legalName, tinCountry);
  // After storeCompanyTin, which makes sure the org_profile row exists.
  await db.query(`UPDATE org_profile SET registration_court = $2, updated_at = now() WHERE organization_id = $1`, [
    organizationId,
    registrationCourt,
  ]);
  const outcome = await runVatCheck(db, saved, deps);
  const profile = (await getBillingProfile(db, organizationId)) ?? saved;
  return { profile, outcome };
}
