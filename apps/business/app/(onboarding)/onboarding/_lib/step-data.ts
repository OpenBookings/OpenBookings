import { z } from "zod";
import { EU_COUNTRY_CODES } from "@openbookings/billing/vat";
import { compactCompanyNumber, isValidKvk, isValidRsin } from "@/lib/onboarding/ids";
import type { LegalSignatureRecord } from "./host-agreement";

/**
 * What the browser may write into `host_onboarding.step_data`, and what a
 * finished step must hold.
 *
 * The step name becomes a top-level key of the stored JSON, and that JSON also
 * holds values the server owns: `stripe_account_id` (read by promotion.ts as
 * the property's payout account) and the signed agreement under
 * `legal-n-boring`. An unchecked step name would let a host overwrite either.
 * So only the two steps the onboarding forms save are accepted, each parsed to
 * exactly its fields; everything else is written by a dedicated server-side
 * action that computes its own value. `company.vies` is one of those: the
 * server's VIES answer, never taken from the browser.
 *
 * Pure (no database), so the forms can show the same messages the server gives.
 */

/** A VIES answer for one VAT number, stored under `company.vies` by the server. */
export interface CompanyVies {
  /** The VAT number this answer is about (compact). A different number has no answer yet. */
  vatNumber: string;
  valid: boolean;
  requestId: string | null;
  checkedAt: string;
  /** The company name VIES gave, when it gives one. */
  name?: string | null;
}

export interface RegisteredAddress {
  line1: string;
  postalCode: string;
  city: string;
  countryCode: string;
}

/** Step 1: who the agreement is with, and the company data DAC7 needs. */
export interface CompanyData {
  legalName: string;
  vatNumber: string;
  /** KvK number for a Dutch company; the company registration number elsewhere. */
  registrationNumber: string;
  /** RSIN for a Dutch company; the tax identification number elsewhere. */
  tin: string;
  registeredAddress: RegisteredAddress;
  /** The person filling this in, who accepts the agreement when they sign themselves. */
  fullName: string;
  roleTitle: string;
}

export interface HotelAddress {
  streetAddress: string;
  city: string;
  postalCode: string;
  country: string;
}

/** Step 2: the hotel. Everything guests see beyond this is listing work on the dashboard. */
export interface HotelData {
  name: string;
  rooms: number;
  /** The phone number guests can call (the trader contact the listing must show). */
  phone: string;
  address: HotelAddress;
  /** [longitude, latitude], MapLibre's order. Null until the host places the pin. */
  coordinates: [number, number] | null;
}

/** What is stored under `company`: the form's fields (possibly a draft) and the server's VIES answer. */
export type StoredCompany = Partial<Omit<CompanyData, "registeredAddress">> & {
  registeredAddress?: Partial<RegisteredAddress>;
  vies?: CompanyVies;
};

export type StoredHotel = Partial<Omit<HotelData, "address" | "rooms">> & {
  rooms?: number | null;
  address?: Partial<HotelAddress>;
};

/** Old wizard (before 2026-12): an earlier legal step's details, kept when the host reset it. */
interface LegalAttemptRecord {
  resetAt: string;
  legalCompanyName: string;
  fullName: string;
  roleTitle: string;
  vatNumber?: string;
  cocNumber?: string;
  partnerAgreement?: LegalSignatureRecord;
  dpa?: LegalSignatureRecord;
}

/**
 * The agreement record, under the old wizard's key `legal-n-boring`. The new
 * wizard keeps the Host Agreement acceptance here too, so the signature's
 * WHERE guard and rows from the old wizard keep working. The company fields
 * are the old wizard's; the new one keeps them under `company`.
 */
export interface LegalNBoringData {
  legalCompanyName?: string;
  fullName?: string;
  roleTitle?: string;
  vatNumber?: string;
  cocNumber?: string;
  /** Acceptance of the Host Agreement, with the version accepted (see host-agreement.ts). */
  hostAgreement?: LegalSignatureRecord;
  /**
   * Legacy: clicks on the unversioned "Partner Agreement" button, which showed
   * no text. Kept as history; they do not count as accepting the Host Agreement.
   */
  partnerAgreement?: LegalSignatureRecord;
  /** Legacy: never asked for in the UI. The DPA is part of the Host Agreement. */
  dpa?: LegalSignatureRecord;
  /**
   * Legacy: the old wizard's confirmation that rates include VAT, with tourist
   * tax on top. Still copied to org_consent at provisioning; new hosts confirm
   * it on the rates page.
   */
  ratesInclusive?: LegalSignatureRecord;
  previousAttempts?: LegalAttemptRecord[];
}

/** Old wizard: the property text step. Its name still prefills the hotel step. */
export interface CoreInfoTextData {
  displayName?: string;
  tagline?: string;
  description?: string;
  houseRulesText?: string;
}

/** Old wizard: the address step. Its country is the geocoder's name ("Netherlands"), not a code. */
export interface CoreInfoLocationData {
  streetAddress?: string;
  city?: string;
  country?: string;
  postalCode?: string;
  coordinates?: [number, number] | null;
}

/** Everything in `host_onboarding.step_data`. */
export type OnboardingStepData = {
  company?: StoredCompany;
  hotel?: StoredHotel;
  "legal-n-boring"?: LegalNBoringData;
  "core-info-text"?: CoreInfoTextData;
  "core-info-location"?: CoreInfoLocationData;
  stripe_account_id?: string;
  [key: string]: unknown;
};

/** Only the keys that hold a non-empty string or a value. */
function present<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ) as Partial<T>;
}

/**
 * The company step as it stands: what the host saved under `company`, over
 * what the old wizard's legal step holds. A field the host saved (even
 * cleared) wins over the old value.
 */
export function companyData(stepData: OnboardingStepData): StoredCompany {
  const legacy = stepData["legal-n-boring"];
  const saved = stepData.company ?? {};
  const fromLegacy = legacy
    ? present({
        legalName: legacy.legalCompanyName,
        vatNumber: legacy.vatNumber,
        registrationNumber: legacy.cocNumber,
        fullName: legacy.fullName,
        roleTitle: legacy.roleTitle,
      })
    : {};
  return { ...fromLegacy, ...saved };
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** An EU country code for a code or an English country name ("Netherlands" → "NL"), else the input. */
export function countryCodeFor(raw: string | undefined | null): string {
  const value = (raw ?? "").trim();
  if (/^[a-z]{2}$/i.test(value)) return value.toUpperCase();
  const lower = value.toLowerCase();
  return EU_COUNTRY_CODES.find((code) => regionNames.of(code)?.toLowerCase() === lower) ?? value;
}

/**
 * The hotel step as it stands: what the host saved under `hotel`, over the
 * old wizard's property name and address.
 */
export function hotelData(stepData: OnboardingStepData): StoredHotel {
  const text = stepData["core-info-text"];
  const location = stepData["core-info-location"];
  const saved = stepData.hotel ?? {};
  const fromLegacy: StoredHotel = present({
    name: text?.displayName,
    address: location
      ? present({
          streetAddress: location.streetAddress,
          city: location.city,
          postalCode: location.postalCode,
          country: location.country ? countryCodeFor(location.country) : undefined,
        })
      : undefined,
    coordinates: location?.coordinates ?? undefined,
  });
  return { ...fromLegacy, ...saved };
}

// ---------------------------------------------------------------------------

/** Control characters and Unicode line/paragraph separators. */
const MULTILINE = /[\p{Cc}\u2028\u2029]/u;

const draftText = (max: number) => z.string().max(max);

const line = (label: string, max = 200) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `Keep ${label.toLowerCase()} under ${max} characters`)
    .refine((v) => !MULTILINE.test(v), `${label} must be a single line`);

const euCountry = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .transform((v) => v.toUpperCase())
    .refine((v) => EU_COUNTRY_CODES.includes(v), "OpenBookings is for companies and hotels in the EU");

const coordinates = z
  .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .nullable();

/** A VAT id without spaces, dots or dashes, in upper case (as billing stores it). */
export function compactVat(value: string): string {
  return value.replace(/[\s.\-]/g, "").toUpperCase();
}

/** The VAT prefix tax offices and VIES use for a country (Greece is `EL`, not `GR`). */
export function vatPrefix(countryCode: string): string {
  return countryCode === "GR" ? "EL" : countryCode;
}

const companyDraftSchema = z.object({
  legalName: draftText(200),
  vatNumber: draftText(50),
  registrationNumber: draftText(50),
  tin: draftText(50),
  registeredAddress: z
    .object({
      line1: draftText(200),
      postalCode: draftText(20),
      city: draftText(120),
      countryCode: draftText(2),
    })
    .partial(),
  fullName: draftText(200),
  roleTitle: draftText(200),
}).partial();

const hotelDraftSchema = z.object({
  name: draftText(200),
  rooms: z.number().int().min(0).max(100_000).nullable(),
  phone: draftText(50),
  address: z
    .object({
      streetAddress: draftText(200),
      city: draftText(120),
      postalCode: draftText(20),
      country: draftText(2),
    })
    .partial(),
  coordinates,
}).partial();

export const companySchema = z
  .object({
    legalName: line("Legal name"),
    vatNumber: z
      .string({ error: "VAT number is required" })
      .trim()
      .min(1, "VAT number is required")
      .transform(compactVat)
      .refine(
        (v) => /^[A-Z]{2}[A-Z0-9]{2,12}$/.test(v),
        "Enter the VAT number with its country prefix, for example NL123456789B01",
      ),
    registrationNumber: line("Registration number", 50),
    tin: line("Tax identification number", 50),
    registeredAddress: z.object({
      line1: line("Address"),
      postalCode: line("Postal code", 20),
      city: line("City", 120),
      countryCode: euCountry("Country"),
    }).prefault({} as never), // so a missing address reports each field
    fullName: line("Your name"),
    roleTitle: line("Your role"),
  })
  .superRefine((v, ctx) => {
    const country = v.registeredAddress.countryCode;
    if (!v.vatNumber.startsWith(vatPrefix(country))) {
      ctx.addIssue({ code: "custom", path: ["vatNumber"], message: "The VAT number must start with your country's prefix" });
    }
    // KvK and RSIN are Dutch; elsewhere the numbers are taken as given (P5).
    if (country === "NL") {
      if (!isValidKvk(v.registrationNumber)) {
        ctx.addIssue({ code: "custom", path: ["registrationNumber"], message: "Enter the 8-digit KvK number" });
      }
      if (!isValidRsin(v.tin)) {
        ctx.addIssue({ code: "custom", path: ["tin"], message: "Enter the RSIN: 9 digits, as on your KvK extract" });
      }
    }
  })
  .transform((v) =>
    v.registeredAddress.countryCode === "NL"
      ? { ...v, registrationNumber: compactCompanyNumber(v.registrationNumber), tin: compactCompanyNumber(v.tin) }
      : v,
  );

export const hotelSchema = z.object({
  name: line("Hotel name"),
  rooms: z
    .number({ error: "Rooms is required" })
    .int("Rooms is a whole number")
    .min(1, "A hotel has at least one room")
    .max(2000, "Contact us for hotels with more than 2,000 rooms"),
  phone: line("Phone for guests", 50).refine(
    (v) => /^\+?[0-9 ()\-./]+$/.test(v) && v.replace(/\D/g, "").length >= 6,
    "Enter a phone number guests can call, for example +31 20 123 4567",
  ),
  address: z.object({
    streetAddress: line("Street address"),
    city: line("City", 120),
    postalCode: line("Postal code", 20),
    country: euCountry("Country"),
  }).prefault({} as never), // so a missing address reports each field
  coordinates: coordinates.default(null),
});

const DRAFT_SCHEMAS = { company: companyDraftSchema, hotel: hotelDraftSchema } as const;
const STEP_SCHEMAS = { company: companySchema, hotel: hotelSchema } as const;

export type ClientStep = keyof typeof DRAFT_SCHEMAS;
export type StepValues = { company: CompanyData; hotel: HotelData };

export function isClientStep(step: unknown): step is ClientStep {
  return typeof step === "string" && Object.hasOwn(DRAFT_SCHEMAS, step);
}

/**
 * A draft of `step` as the host typed it so far, or null when the step is not
 * one the browser may save or the data does not fit. Unknown fields (and the
 * server's `vies`) are dropped, not stored.
 */
export function parseDraft(step: unknown, data: unknown): Record<string, unknown> | null {
  if (!isClientStep(step)) return null;
  const parsed = DRAFT_SCHEMAS[step].safeParse(data);
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}

export type StepValidation<S extends ClientStep> =
  | { ok: true; data: StepValues[S] }
  | { ok: false; fieldErrors: Record<string, string> };

/** Whether `data` is a finished `step`, with a message per field (keyed by dotted path) when not. */
export function validateStep<S extends ClientStep>(step: S, data: unknown): StepValidation<S> {
  if (!isClientStep(step)) return { ok: false, fieldErrors: { "": "Unknown step" } };
  const parsed = STEP_SCHEMAS[step].safeParse(data);
  if (parsed.success) return { ok: true, data: parsed.data as StepValues[S] };
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.join(".");
    fieldErrors[key] ??= issue.message;
  }
  return { ok: false, fieldErrors };
}

/**
 * The property's country as an EU country code, or null. OpenBookings is for
 * properties in the EU only; the Stripe account's country is fixed at
 * creation, so a non-EU country has to be stopped before that.
 */
export function euPropertyCountry(raw: string | undefined | null): string | null {
  const code = (raw ?? "").trim().toUpperCase();
  return EU_COUNTRY_CODES.includes(code) ? code : null;
}

/**
 * The company fields an accepted agreement names (who it is with, and who
 * accepted it). Once the current version is accepted they are fixed: changing
 * them would make the record say something nobody accepted.
 */
export const AGREEMENT_NAMED_FIELDS = ["legalName", "fullName", "roleTitle"] as const;

/** Which of the agreement-named fields `next` changes compared with `current`. */
export function changedAgreementFields(
  current: StoredCompany,
  next: Pick<CompanyData, (typeof AGREEMENT_NAMED_FIELDS)[number]>,
): string[] {
  return AGREEMENT_NAMED_FIELDS.filter((key) => (current[key] ?? "").trim() !== next[key].trim());
}
