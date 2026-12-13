import type { HotelPageData } from "./hotel-page-query";

type Source = Pick<
  HotelPageData,
  | "name"
  | "legal_company_name"
  | "company_registration"
  | "registration_court"
  | "registered_address"
  | "address_line_1"
  | "address_line_2"
  | "postal_code"
  | "city"
  | "country"
>;

export interface BusinessDetails {
  /** The company guests contract with. Never blank: the hotel's name at worst. */
  legalName: string;
  /** "HRB 245871, Amtsgericht München", or the number alone; null when there is none. */
  registration: string | null;
  /** The registered address from Billing, or the hotel's own when Billing has none. */
  addressLines: string[];
}

const clean = (v: string | null | undefined) => v?.trim() || null;

/**
 * What "View business details" and the Legal information line show. The
 * query already prefers Billing over the old per-hotel copy; this decides
 * what is left when a field is still empty, and how the parts read.
 */
export function businessDetails(hotel: Source): BusinessDetails {
  const number = clean(hotel.company_registration);
  const court = clean(hotel.registration_court);
  const registered = hotel.registered_address;
  const address = registered
    ? [registered.line_1, registered.line_2, [registered.postal_code, registered.city, registered.country]]
    : [hotel.address_line_1, hotel.address_line_2, [hotel.postal_code, hotel.city, hotel.country]];
  return {
    legalName: clean(hotel.legal_company_name) ?? hotel.name,
    registration: number ? [number, court].filter(Boolean).join(", ") : null,
    addressLines: address
      .map((part) => (Array.isArray(part) ? part.map(clean).filter(Boolean).join(" ") : clean(part)))
      .filter((line): line is string => !!line),
  };
}
