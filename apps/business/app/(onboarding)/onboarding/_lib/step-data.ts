import { z } from "zod";
import { EU_COUNTRY_CODES } from "@openbookings/billing/vat";
import {
  checksumMessage,
  companyRules,
  compactNumber,
  compactVat,
  isVatIdShape,
  numbersFromVat,
  validVatDigits,
  vatPrefix,
  type CompanyRules,
  type Typed,
} from "@/lib/onboarding/company-ids";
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
  /** The address VIES gave, as one string with newlines, when it gives one. */
  address?: string | null;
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
  /**
   * The company's registration number under its local name (KvK number,
   * enterprise number, SIREN, HRB …; see lib/onboarding/company-ids). Where
   * the VAT number holds it, the server takes it from there.
   */
  registrationNumber: string;
  /** The tax identification number DAC7 reports (RSIN, NIF, Steuernummer …); from the VAT number where it holds it. */
  tin: string;
  /** The country that issued the TIN (DAC7 asks which). The company's country unless the host says otherwise. */
  tinCountry: string;
  /** Germany only: the court whose register holds the company ("Amtsgericht München"). Empty elsewhere. */
  registrationCourt: string;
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
  /** Versions accepted before they took effect, by docId. */
  upcomingAgreements?: Record<string, LegalSignatureRecord>;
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

/**
 * The longest text a draft keeps, per field. A draft over any one of these is
 * refused whole, so the forms put the same numbers on their inputs as
 * `maxLength`: a host can't type past what "Saved as you go" can save.
 */
export const DRAFT_LIMITS = {
  company: {
    legalName: 200,
    vatNumber: 50,
    registrationNumber: 50,
    tin: 50,
    tinCountry: 2,
    registrationCourt: 120,
    line1: 200,
    postalCode: 20,
    city: 120,
    countryCode: 2,
    fullName: 200,
    roleTitle: 200,
  },
  hotel: {
    name: 200,
    phone: 50,
    streetAddress: 200,
    city: 120,
    postalCode: 20,
    country: 2,
  },
} as const;
const C = DRAFT_LIMITS.company;
const H = DRAFT_LIMITS.hotel;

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

/** A VAT id without spaces, dots or dashes, in upper case (as billing stores it); and the country's VAT prefix (EL for Greece). */
export { compactVat, vatPrefix };

const companyDraftSchema = z.object({
  legalName: draftText(C.legalName),
  vatNumber: draftText(C.vatNumber),
  registrationNumber: draftText(C.registrationNumber),
  tin: draftText(C.tin),
  tinCountry: draftText(C.tinCountry),
  registrationCourt: draftText(C.registrationCourt),
  registeredAddress: z
    .object({
      line1: draftText(C.line1),
      postalCode: draftText(C.postalCode),
      city: draftText(C.city),
      countryCode: draftText(C.countryCode),
    })
    .partial(),
  fullName: draftText(C.fullName),
  roleTitle: draftText(C.roleTitle),
}).partial();

const hotelDraftSchema = z.object({
  name: draftText(H.name),
  rooms: z.number().int().min(0).max(100_000).nullable(),
  phone: draftText(H.phone),
  address: z
    .object({
      streetAddress: draftText(H.streetAddress),
      city: draftText(H.city),
      postalCode: draftText(H.postalCode),
      country: draftText(H.country),
    })
    .partial(),
  coordinates,
}).partial();

/** An optional number field: typed text, single line; required or not depends on the country's rules. */
const numberText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep the ${label} under ${max} characters`)
    .refine((v) => !MULTILINE.test(v), `The ${label} must be a single line`)
    .default("");

/** The message for a typed number that fails its rule, or null when it passes. */
function numberIssue(rule: Pick<Typed, "check" | "formatMessage">, rules: CompanyRules, value: string): string | null {
  const check = rule.check(value);
  return check === "ok" ? null : check === "checksum" ? checksumMessage(rules) : rule.formatMessage;
}

type CompanyInput = {
  vatNumber?: unknown;
  registrationNumber?: unknown;
  tin?: unknown;
  tinCountry?: unknown;
  registrationCourt?: unknown;
  registeredAddress?: { countryCode?: unknown };
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * The checks that follow the company's country (lib/onboarding/company-ids):
 * the VAT number's shape, and the registration number, court and TIN the
 * host types. Numbers the VAT number holds aren't checked here: they are
 * taken from it. Runs even when other fields fail, so every message shows at
 * once.
 */
function checkCountryRules(raw: CompanyInput, ctx: z.RefinementCtx) {
  const country = str(raw.registeredAddress?.countryCode).toUpperCase();
  if (!EU_COUNTRY_CODES.includes(country)) return;
  const tinCountry = str(raw.tinCountry).toUpperCase();
  const rules = companyRules(country, tinCountry);
  const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

  if (tinCountry && !EU_COUNTRY_CODES.includes(tinCountry)) {
    issue("tinCountry", "Choose the EU country that issued the tax number");
  }

  const vat = compactVat(str(raw.vatNumber));
  if (isVatIdShape(vat)) {
    if (!vat.startsWith(rules.vatPrefix)) {
      issue("vatNumber", "The VAT number must start with your country's prefix");
    } else if (validVatDigits(rules, vat) === null) {
      issue("vatNumber", `Check the VAT number. It looks like ${rules.vatPrefix}${rules.vatExample}`);
    }
  }

  const registration = rules.registration;
  if (registration.kind === "typed") {
    const value = str(raw.registrationNumber);
    if (!value) issue("registrationNumber", `${registration.label} is required`);
    else {
      const message = numberIssue(registration, rules, value);
      if (message) issue("registrationNumber", message);
    }
    if (registration.court) {
      const court = str(raw.registrationCourt);
      if (!court) issue("registrationCourt", `${registration.court.label} is required`);
      else if (court.length > 120) issue("registrationCourt", "Keep the court under 120 characters");
      else if (MULTILINE.test(court)) issue("registrationCourt", "The court must be a single line");
    }
  }

  const tin = rules.tin;
  if (tin.kind !== "from-vat") {
    const value = str(raw.tin);
    if (!value) issue("tin", `${tin.label} is required`);
    else {
      const message = numberIssue(tin, rules, value);
      if (message) issue("tin", message);
    }
  }
}

/**
 * The numbers as stored: those the VAT number holds taken from it (the
 * browser's copy is never trusted), typed ones in their compact or usual
 * form, the TIN's country filled in, the court only for Germany.
 */
function storedNumbers(v: CompanyData): CompanyData {
  const country = v.registeredAddress.countryCode;
  const tinCountry = v.tinCountry.toUpperCase() || country;
  const rules = companyRules(country, tinCountry);
  const fromVat = numbersFromVat(rules, v.vatNumber);
  const tin =
    rules.tin.kind === "from-vat" ? (fromVat.tin ?? "") : rules.tin.normalize(v.tin);
  const registrationNumber =
    rules.registration.kind === "from-vat"
      ? (fromVat.registrationNumber ?? "")
      : rules.registration.kind === "same-as-tin"
        ? tin
        : rules.registration.normalize(v.registrationNumber);
  const registrationCourt =
    rules.registration.kind === "typed" && rules.registration.court ? v.registrationCourt.trim() : "";
  return { ...v, registrationNumber, tin, tinCountry, registrationCourt };
}

export const companySchema = z
  .object({
    legalName: line("Legal name"),
    vatNumber: z
      .string({ error: "VAT number is required" })
      .trim()
      .min(1, "VAT number is required")
      .transform(compactVat)
      .refine(
        isVatIdShape,
        "Enter the VAT number with its country prefix, for example NL123456789B01",
      ),
    registrationNumber: numberText("registration number", 50),
    tin: numberText("tax number", 50),
    tinCountry: z.string().trim().max(2).default(""),
    registrationCourt: numberText("court", 120),
    registeredAddress: z.object({
      line1: line("Address"),
      postalCode: line("Postal code", 20),
      city: line("City", 120),
      countryCode: euCountry("Country"),
    }).prefault({} as never), // so a missing address reports each field
    fullName: line("Your name"),
    roleTitle: line("Your role"),
  })
  .superRefine((v, ctx) => checkCountryRules(v as CompanyInput, ctx), {
    // Zod skips refinements once a field fails; these messages belong with the others.
    when: () => true,
  } as never)
  .transform(storedNumbers);

/** What Billing lets a host change: the only problems a finished company is asked to fix there. */
const BILLING_FIELDS = new Set(["legalName", "vatNumber", "registrationNumber", "registrationCourt", "tin", "tinCountry"]);

/**
 * What no longer holds for a company that finished onboarding, under the
 * company step's current rules: its VAT number, registration number (with
 * its court, in Germany) and tax number (a number the VAT number holds must
 * be that number). The signer's
 * name and role aren't kept after onboarding, so those aren't asked for.
 * Keyed as validateStep's field errors; empty when it passes.
 */
export function storedCompanyProblems(
  company: Partial<Omit<CompanyData, "fullName" | "roleTitle" | "registeredAddress">> & {
    registeredAddress?: Partial<RegisteredAddress>;
  },
): Record<string, string> {
  const result = validateStep("company", { ...company, fullName: "-", roleTitle: "-" });
  const problems = result.ok
    ? {}
    : Object.fromEntries(Object.entries(result.fieldErrors).filter(([key]) => BILLING_FIELDS.has(key)));
  const rules = companyRules(company.registeredAddress?.countryCode ?? "", company.tinCountry);
  const fromVat = numbersFromVat(rules, company.vatNumber ?? "");
  const extra: Record<string, string> = {};
  if (rules.registration.kind === "from-vat" && fromVat.registrationNumber && !("registrationNumber" in problems)) {
    if (compactNumber(company.registrationNumber ?? "") !== compactNumber(fromVat.registrationNumber)) {
      extra.registrationNumber = `The ${rules.registration.label} is the one in your VAT number`;
    }
  }
  if (rules.tin.kind === "from-vat" && fromVat.tin && !("tin" in problems)) {
    if (compactNumber(company.tin ?? "") !== fromVat.tin) {
      extra.tin = `The ${rules.tin.label} is the one in your VAT number`;
    }
  }
  return { ...problems, ...extra };
}

export const hotelSchema = z.object({
  name: line("Hotel name"),
  rooms: z
    .number({ error: "Rooms is required" })
    .int("Rooms is a whole number")
    .min(1, "A hotel has at least one room")
    .max(2000, "Contact us for hotels with more than 2,000 rooms"),
  phone: line("Phone for guests", 50).refine(
    (v) => /^\+?[0-9 ()\-./]+$/.test(v) && v.replace(/\D/g, "").length >= 6,
    "Enter a phone number guests can call, starting with the country code",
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
