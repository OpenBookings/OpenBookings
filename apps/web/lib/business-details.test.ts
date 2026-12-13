import { describe, expect, test } from "bun:test";
import { businessDetails } from "./business-details";

const hotel = {
  name: "Hotel Isar",
  legal_company_name: "Isar Hotels GmbH",
  company_registration: "HRB 245871",
  registration_court: "Amtsgericht München",
  registered_address: { line_1: "Leopoldstraße 1", line_2: null, postal_code: "80802", city: "München", country: "DE" },
  address_line_1: "Am Isarufer 5",
  address_line_2: null,
  postal_code: "80469",
  city: "München",
  country: "DE",
};

describe("businessDetails", () => {
  test("the registered address from Billing, not the hotel's own", () => {
    expect(businessDetails(hotel).addressLines).toEqual(["Leopoldstraße 1", "80802 München DE"]);
  });

  test("the registration number with its register court", () => {
    expect(businessDetails(hotel).registration).toBe("HRB 245871, Amtsgericht München");
  });

  test("the number alone where there is no court", () => {
    expect(businessDetails({ ...hotel, registration_court: null }).registration).toBe("HRB 245871");
  });

  test("no number, no line, even with a court", () => {
    expect(businessDetails({ ...hotel, company_registration: " " }).registration).toBeNull();
  });

  test("without a registered address, the hotel's own address, so nothing goes blank", () => {
    expect(businessDetails({ ...hotel, registered_address: null }).addressLines).toEqual(["Am Isarufer 5", "80469 München DE"]);
  });

  test("a page cached before Billing was read has neither field", () => {
    const { registration_court: _c, registered_address: _a, ...old } = hotel;
    expect(businessDetails(old)).toEqual({
      legalName: "Isar Hotels GmbH",
      registration: "HRB 245871",
      addressLines: ["Am Isarufer 5", "80469 München DE"],
    });
  });

  test("a blank legal name falls back to the hotel's name", () => {
    expect(businessDetails({ ...hotel, legal_company_name: null }).legalName).toBe("Hotel Isar");
    expect(businessDetails({ ...hotel, legal_company_name: "  " }).legalName).toBe("Hotel Isar");
  });

  test("the second address line when Billing has one", () => {
    const registered_address = { ...hotel.registered_address, line_2: "3. OG" };
    expect(businessDetails({ ...hotel, registered_address }).addressLines).toEqual(["Leopoldstraße 1", "3. OG", "80802 München DE"]);
  });
});
