import { describe, expect, test } from "bun:test";
import { hotelFormErrors, hotelFormValues, meetsRoomMinimum } from "./hotel-form";

describe("the room minimum (Q1, P11)", () => {
  test("20 rooms or more continue; fewer don't; not filled in yet is not below", () => {
    expect(meetsRoomMinimum(20)).toBe(true);
    expect(meetsRoomMinimum(120)).toBe(true);
    expect(meetsRoomMinimum(19)).toBe(false);
    expect(meetsRoomMinimum(null)).toBe(true);
  });
});

describe("hotel form values", () => {
  test("prefills from the old wizard's name and address, country as a code", () => {
    const values = hotelFormValues({
      name: "Hotel De Gouden Leeuw",
      address: { streetAddress: "Herengracht 214", city: "Amsterdam", country: "NL" },
    });
    expect(values).toEqual({
      name: "Hotel De Gouden Leeuw",
      rooms: null,
      phone: "",
      address: { streetAddress: "Herengracht 214", city: "Amsterdam", postalCode: "", country: "NL" },
      coordinates: null,
    });
  });
});

describe("validation messages, from the server's schema", () => {
  test("say what is missing", () => {
    const errors = hotelFormErrors(hotelFormValues({}));
    expect(errors.name).toBe("Hotel name is required");
    expect(errors.rooms).toBe("Rooms is required");
    expect(errors.phone).toBe("Phone for guests is required");
    expect(errors["address.streetAddress"]).toBe("Street address is required");
  });

  test("a complete hotel has none", () => {
    expect(
      hotelFormErrors({
        name: "Hotel De Gouden Leeuw",
        rooms: 42,
        phone: "+31 20 123 4567",
        address: { streetAddress: "Herengracht 214", city: "Amsterdam", postalCode: "1016 BS", country: "NL" },
        coordinates: [4.89, 52.37],
      }),
    ).toEqual({});
  });
});
