import { describe, expect, it } from "bun:test";
import { euroAmounts, statedAmounts, toCents, unsupportedAmount } from "./reply-check";

describe("toCents", () => {
  it.each([
    ["125.50", 12550],
    ["125,50", 12550],
    ["125", 12500],
    ["125.5", 12550],
    ["1.234,56", 123456],
    ["1,234.56", 123456],
    ["1.234", 123400],
    ["12550", 1255000],
  ])("%s → %d", (raw, cents) => {
    expect(toCents(raw)).toBe(cents);
  });
});

describe("euroAmounts", () => {
  it("reads the ways an amount gets written", () => {
    expect(euroAmounts("You paid €207.00, of which € 16,50 tourist tax, and 20 euros at the property.")).toEqual([
      20700, 1650, 2000,
    ]);
    expect(euroAmounts("Totaal: 1.234,56 € of EUR 12550")).toEqual([123456, 1255000]);
  });

  it("reads thousands grouped with an ordinary space, with the € before or after", () => {
    expect(euroAmounts("€1 234,56 of 1 234,56 € of EUR 1 234")).toEqual([123456, 123456, 123400]);
  });

  it("ignores numbers that aren't euro amounts", () => {
    expect(euroAmounts("Check in on 1 September at 15:00, booking OB-B7B0-2A1C, 2 adults.")).toEqual([]);
  });
});

describe("statedAmounts", () => {
  it("also reads two-decimal numbers written without a currency marker", () => {
    expect(statedAmounts("You will get 84.50 back, or 1.234,56 in total.")).toEqual([8450, 123456]);
  });

  it("leaves dates, times, percentages, ratings and plain counts alone", () => {
    expect(
      statedAmounts("On 06.12.2026 at 14.30 uur (2.30pm), 12.50% off, rated 8.50/10, 3 nights, version 4.1."),
    ).toEqual([]);
  });
});

describe("unsupportedAmount", () => {
  const lookup = [
    {
      name: "get_reservation",
      args: {},
      result: { total: "€207.00", tourist_tax: "€16.50", rooms: [{ stay_total: "€190.50", pay_at_property: "€20.00" }] },
    },
  ];

  it("passes amounts that came from a lookup", () => {
    expect(unsupportedAmount("You paid €207.00: €190.50 for the room and €16.50 tourist tax.", lookup, [])).toBeNull();
  });

  it("passes amounts given in cents", () => {
    const cents = [{ name: "t", args: {}, result: { total_cents: 20700, amount: 5000, amountRefunded: 5000 } }];
    expect(unsupportedAmount("€50.00 of your €207.00 was refunded.", cents, [])).toBeNull();
  });

  it("passes Stripe amounts and refunds", () => {
    const payment = [
      { name: "get_payment_status", args: {}, result: { amount: "€207.00", amount_refunded: "€50.00", refunds: [{ amount: "€50.00" }] } },
    ];
    expect(unsupportedAmount("€50.00 of your €207.00 was refunded.", payment, [])).toBeNull();
  });

  it("passes a thousands amount however the reply writes it, and stops it with a digit lost", () => {
    const booking = [{ name: "get_booking", args: {}, result: { booking: { total: "€2,501.60" } } }];
    for (const reply of ["Total €2,501.60", "Totaal € 2.501,60", "2 501,60 €", "EUR 2501.60"]) {
      expect(unsupportedAmount(reply, booking, [])).toBeNull();
    }
    expect(unsupportedAmount("Total €250.16", booking, [])).toBe("€250.16");
  });

  it("passes an amount the guest wrote themselves", () => {
    expect(unsupportedAmount("You mention a charge of €300. I can't find it.", [], ["I was charged 300 euro twice!"])).toBeNull();
  });

  it("passes amounts quoted in a help-docs passage", () => {
    const search = [{ name: "search_help", args: {}, result: { passages: [{ text: "Payouts under €1.00 wait for the next run." }] } }];
    expect(unsupportedAmount("Payouts under €1.00 wait for the next one.", search, [])).toBe(null);
  });

  it("stops an amount the model worked out itself", () => {
    // 207.00 - 16.50: plausible, maybe right, and forbidden.
    expect(unsupportedAmount("If you cancel now you get €190.50 back.", [{ ...lookup[0]!, result: { total_cents: 20700, tourist_tax_cents: 1650 } }], [])).toBe("€190.50");
  });

  it("stops an amount with no lookup at all", () => {
    expect(unsupportedAmount("The refund is usually €25.", [], ["how much do I get back?"])).toBe("€25.00");
  });

  it("stops a made-up amount written without the € sign", () => {
    expect(unsupportedAmount("You will get 84.50 back.", lookup, [])).toBe("€84.50");
  });

  it("passes a lookup amount written without the € sign", () => {
    expect(unsupportedAmount("Your total was 207.00, tourist tax 16.50.", lookup, [])).toBeNull();
  });

  it("checks a space-grouped amount as a whole, not by its first digits", () => {
    const total = [{ name: "get_reservation", args: {}, result: { total_cents: 123456 } }];
    expect(unsupportedAmount("Le total est de 1 234,56 € (€1 234,56).", total, [])).toBeNull();
    // Only €1 was given: "€1 234,56" must not pass on it.
    expect(unsupportedAmount("Le total est de €1 234,56.", [{ name: "x", args: {}, result: { fee_cents: 100 } }], [])).toBe("€1234.56");
  });

  it("does not take a count for an amount", () => {
    // `adults: 2` is not a cents field, so "€0.02" can't sneak through on it.
    expect(unsupportedAmount("That's €0.02.", [{ name: "get_reservation", args: {}, result: { adults: 2 } }], [])).toBe("€0.02");
  });
});
