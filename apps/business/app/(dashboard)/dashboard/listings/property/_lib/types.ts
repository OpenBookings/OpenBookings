import type { PropertyCancellationTier } from "@openbookings/pricing";
import type { TouristTaxRule } from "@openbookings/pricing";

/** The groups the editor's nav rail lists, in the order the guest sees them. */
export const SECTION_IDS = [
  "identity",
  "photos",
  "overview",
  "policies",
  "tourist-tax",
  "location",
  "contact",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

export const SECTION_LABELS: Record<SectionId, string> = {
  identity: "Identity",
  photos: "Photos",
  overview: "Overview",
  policies: "Policies",
  "tourist-tax": "Tourist tax",
  location: "Location",
  contact: "Contact",
};

export type ImageGroup = "hero-image" | "logo" | "gallery";


/** Columns of `properties` this editor reads or writes. Times are "HH:MM". */
export interface PropertyRecord {
  id: string;
  name: string;
  slug: string;
  subtitle: string | null;
  addressLine1: string;
  addressLine2: string | null;
  postalCode: string | null;
  city: string;
  country: string;
  timezone: string;
  lat: number | null;
  lon: number | null;
  /** The host placed the pin by hand, so address edits leave it alone. */
  pinSetManually: boolean;
  checkInTime: string;
  checkInUntil: string | null;
  checkOutTime: string;
  isActive: boolean;
  /** Annex B base tier (0027). Changes apply to new bookings only. */
  cancellationTier: PropertyCancellationTier;
  /** The rules a booking made now gets. */
  policyVersion: string;
  /**
   * When the host last chose the tier (0071), ISO; null while it is still the
   * default nobody picked. Go live waits for a choice (P3).
   */
  cancellationTierSetAt: string | null;
}

/**
 * The `property_content` columns the editor uses. Money fields are whole
 * currency units. The company's legal details are edited in Billing: the
 * old legal_company_name, company_registration and vat_number columns stay
 * only as the guest page's fallback.
 */
export interface PropertyContentRecord {
  overviewHeadline: string | null;
  overviewDescription: string | null;
  locationAbout: string | null;
  ctaHeadline: string | null;
  ctaBody: string | null;
  finePrint: string[];
  reception24h: boolean;
  prepaymentRequired: boolean;
  childrenWelcome: boolean;
  minCheckInAge: number | null;
  petsAllowed: boolean;
  paymentMethods: string[];
  contactEmail: string | null;
  contactPhone: string | null;
}

export interface PropertyImageRecord {
  id: string;
  url: string;
  group: ImageGroup;
  sortOrder: number;
  altText: string | null;
}

export interface HighlightRecord {
  id: string;
  label: string;
  icon: string;
  distance: string;
  sortOrder: number;
}

/** A saved row of `tourist_tax_rules`. */
export interface TouristTaxRuleRecord extends TouristTaxRule {
  id: string;
}

interface TouristTaxData {
  /** Every rule, oldest first. */
  rules: TouristTaxRuleRecord[];
  /** `properties.commission_rate`, e.g. 0.045. The calculator shows it. */
  commissionRate: number;
  /**
   * Today in the property's own time zone, "YYYY-MM-DD". Decides which rule is
   * current and which may still be deleted, the same way the save path does.
   */
  today: string;
}

/** Everything the editor screen needs, loaded in one pass. */
export interface PropertyEditorData {
  property: PropertyRecord;
  content: PropertyContentRecord;
  images: PropertyImageRecord[];
  highlights: HighlightRecord[];
  amenityIds: string[];
  touristTax: TouristTaxData;
}

export type { FormState } from "../../_lib/editor";
