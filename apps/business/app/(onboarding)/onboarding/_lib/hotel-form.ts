import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { validateStep, type HotelData, type StoredHotel } from "./step-data";

/** The hotel step's form values: rooms stay null until the host types a number. */
export type HotelFormValues = Omit<HotelData, "rooms"> & { rooms: number | null };

export function hotelFormValues(stored: StoredHotel): HotelFormValues {
  const address = stored.address ?? {};
  return {
    name: stored.name ?? "",
    rooms: typeof stored.rooms === "number" ? stored.rooms : null,
    phone: stored.phone ?? "",
    address: {
      streetAddress: address.streetAddress ?? "",
      city: address.city ?? "",
      postalCode: address.postalCode ?? "",
      country: address.country ?? "",
    },
    coordinates: stored.coordinates ?? null,
  };
}

/** Whether a room count may continue. Not filled in yet is not "below": the schema asks for it. */
export function meetsRoomMinimum(rooms: number | null | undefined): boolean {
  return typeof rooms !== "number" || rooms >= MIN_HOTEL_ROOMS;
}

/** One message per field (dotted keys, as the server's fieldErrors), or {} when the step is complete. */
export function hotelFormErrors(values: HotelFormValues): Record<string, string> {
  const result = validateStep("hotel", { ...values, rooms: values.rooms ?? undefined });
  return result.ok ? {} : result.fieldErrors;
}

/** Each EU country's international calling code. */
export const CALLING_CODES: Record<string, string> = {
  AT: "43",
  BE: "32",
  BG: "359",
  CY: "357",
  CZ: "420",
  DE: "49",
  DK: "45",
  EE: "372",
  ES: "34",
  FI: "358",
  FR: "33",
  GR: "30",
  HR: "385",
  HU: "36",
  IE: "353",
  IT: "39",
  LT: "370",
  LU: "352",
  LV: "371",
  MT: "356",
  NL: "31",
  PL: "48",
  PT: "351",
  RO: "40",
  SE: "46",
  SI: "386",
  SK: "421",
};

/** The phone field's example, in the hotel's country: "e.g. +33 …". Dutch until a country is known. */
export function phonePlaceholder(country: string): string {
  return `e.g. +${CALLING_CODES[country.trim().toUpperCase()] ?? CALLING_CODES.NL} …`;
}
