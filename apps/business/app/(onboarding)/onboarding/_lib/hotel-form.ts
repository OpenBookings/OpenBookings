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
