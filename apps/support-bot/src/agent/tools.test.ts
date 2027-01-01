import { beforeEach, describe, expect, it } from "bun:test";
import { reservations, resetMocks, stripePayment } from "../testing/mocks";
import type { ToolContext } from "./tools";

// Dynamic, like the other suites: the db doubles above must be registered
// before tools.ts binds its imports.
const { executeTool, guestToolSchemas, TOOLS } = await import("./tools");

const GUEST: ToolContext = { guestEmail: "guest@example.com", guestEmailVerified: true };
/** An email the visitor merely typed: usable with a booking reference, never to list bookings. */
const UNVERIFIED: ToolContext = { guestEmail: "guest@example.com", guestEmailVerified: false };
const ANONYMOUS: ToolContext = { guestEmail: null, guestEmailVerified: false };

const OWN_REF = "11111111-1111-1111-1111-111111111111";
const OTHER_REF = "22222222-2222-2222-2222-222222222222";
/** What the bot shows for OWN_REF. */
const OWN_OB = "OB-1111-1111";

beforeEach(() => {
  resetMocks();
  reservations.set(OWN_REF, { bookingId: OWN_REF, guestEmail: "guest@example.com" });
  reservations.set(OTHER_REF, { bookingId: OTHER_REF, guestEmail: "victim@example.com" });
});

describe("guestToolSchemas", () => {
  it("declares all five tools with object parameter schemas", () => {
    const schemas = guestToolSchemas();
    const names = schemas.map((s) => s.function.name).sort();
    expect(names).toEqual([
      "escalate_to_human",
      "get_cancellation_policy",
      "get_payment_status",
      "get_reservation",
      "search_help",
    ]);
    for (const s of schemas) {
      expect((s.function.parameters as { type: string }).type).toBe("object");
    }
  });

  it("exposes no argument by which the model could name a different guest", () => {
    // Regression guard: the tools' authorization rests on identity being
    // absent from the argument surface. Re-adding a guest_email or a raw
    // payment_intent_id parameter would reopen the unauthorized-lookup hole.
    const forbidden = ["guest_email", "email", "payment_intent_id", "customer_id", "user_id"];
    for (const schema of guestToolSchemas()) {
      const params = schema.function.parameters as { properties?: Record<string, unknown> };
      for (const name of Object.keys(params.properties ?? {})) {
        expect(forbidden).not.toContain(name);
      }
    }
  });
});

describe("search_help about one booking", () => {
  const search = (booking_reference: string | undefined, ctx = GUEST) => executeTool("search_help", { query: "problem with your stay refund", booking_reference }, ctx);

  it("says nothing about another guest's booking that it wouldn't say about an unknown one", async () => {
    const other = await search(OTHER_REF);
    expect(other).toEqual(await search("33333333-3333-3333-3333-333333333333"));
    expect(JSON.stringify(other)).not.toContain("passages");
    expect(JSON.stringify(other)).toContain("search again without booking_reference");
    expect(JSON.stringify(await search(OWN_REF, ANONYMOUS))).not.toContain("passages");
    expect(JSON.stringify(await search(OWN_OB, UNVERIFIED))).not.toContain("passages");
  });

  it("searches the Terms the guest's own booking was made under", async () => {
    reservations.set(OWN_REF, { bookingId: OWN_REF, guestEmail: "guest@example.com", termsVersion: "2026-12-12" });
    const own = (await search(OWN_REF)) as { result: { passages: { source: string; version: string; in_force_for?: string[] }[] } };
    const terms = own.result.passages.filter((p) => p.source === "Terms of Service");
    expect(terms.length).toBeGreaterThan(0);
    for (const p of terms) expect(p).toMatchObject({ version: "2026-12-12", in_force_for: [OWN_OB] });
    expect(JSON.stringify(await search(undefined))).not.toContain("in_force_for");
  });
});

describe("amounts", () => {
  // Written in euros by code, so the model copies a figure instead of
  // converting cents (it once wrote €250.16 for 250160). Never a whole-euro
  // column from before 0058.
  it("gives the model euros, never cents or the whole-euro columns", async () => {
    const result = await executeTool("get_reservation", { booking_reference: OWN_REF }, GUEST);
    expect(result).toMatchObject({
      ok: true,
      result: {
        total: "€207.00",
        rooms_total: "€190.50",
        tourist_tax: "€16.50",
        rooms: [{ stay_total: "€190.50", pay_at_property: "€20.00" }],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/_cents|total_amount|price_per_night/);
  });

  it("shows the payment in euros and keeps the cents for the dispute and refund rule", async () => {
    stripePayment.summary = {
      paymentIntentId: "pi_test",
      status: "succeeded",
      amount: 250160,
      currency: "eur",
      amountRefunded: 25000,
      fullyRefunded: false,
      disputed: false,
      refunds: [{ id: "re_1", status: "succeeded", amount: 25000, currency: "eur", reason: null, created: "2026-12-15T10:00:00.000Z" }],
    };
    const result = await executeTool("get_payment_status", { booking_reference: OWN_REF }, GUEST);
    expect(result).toMatchObject({
      ok: true,
      result: { amount: "€2,501.60", amount_refunded: "€250.00", refunds: [{ amount: "€250.00" }] },
      facts: stripePayment.summary,
    });
    expect(JSON.stringify(result.ok && result.result)).not.toMatch(/250160|25000|amountRefunded/);
  });
});

describe("tool authorization", () => {
  it("returns the guest's own booking by reference", async () => {
    const result = await executeTool("get_reservation", { booking_reference: OWN_REF }, GUEST);
    expect(result).toMatchObject({ ok: true, result: { booking_reference: OWN_OB } });
  });

  it("does not return another guest's booking by reference", async () => {
    const result = await executeTool("get_reservation", { booking_reference: OTHER_REF }, GUEST);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.result).toMatchObject({ found: false });
    expect(JSON.stringify(result)).not.toContain("victim@example.com");
  });

  it("is not an existence oracle: a foreign booking looks exactly like a missing one", async () => {
    const foreign = await executeTool("get_reservation", { booking_reference: OTHER_REF }, GUEST);
    const missing = await executeTool(
      "get_reservation",
      { booking_reference: "33333333-3333-3333-3333-333333333333" },
      GUEST,
    );
    expect(foreign).toEqual(missing);
  });

  it("scopes an unqualified lookup to the context guest, not to anything in the args", async () => {
    // Extra keys are stripped by the schema, so a model that invents
    // `guest_email` cannot redirect the lookup.
    const result = await executeTool("get_reservation", { guest_email: "victim@example.com" }, GUEST);

    expect(result.ok).toBe(true);
    if (result.ok) {
      const bookings = (result.result as { bookings?: Array<{ booking_reference: string }> }).bookings;
      expect(bookings?.map((b) => b.booking_reference)).toEqual([OWN_OB]);
    }
  });

  it("refuses payment and policy lookups for another guest's booking", async () => {
    for (const tool of ["get_payment_status", "get_cancellation_policy"]) {
      const result = await executeTool(tool, { booking_reference: OTHER_REF }, GUEST);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.result).toMatchObject({ found: false });
    }
  });

  it("returns no booking data at all for an unidentified contact", async () => {
    for (const [tool, args] of [
      ["get_reservation", {}],
      ["get_reservation", { booking_reference: OWN_REF }],
      ["get_payment_status", { booking_reference: OWN_REF }],
      ["get_cancellation_policy", { booking_reference: OWN_REF }],
    ] as const) {
      const result = await executeTool(tool, args, ANONYMOUS);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.result).toMatchObject({ found: false });
        expect(JSON.stringify(result.result)).toContain("escalate_to_human");
      }
    }
  });

  it("matches the owner case-insensitively", async () => {
    const result = await executeTool("get_reservation", { booking_reference: OWN_REF }, {
      guestEmail: "guest@example.com",
      guestEmailVerified: true,
    });
    reservations.set(OWN_REF, { bookingId: OWN_REF, guestEmail: "GUEST@Example.com" });
    const mixedCase = await executeTool("get_reservation", { booking_reference: OWN_REF }, GUEST);

    expect(result.ok).toBe(true);
    expect(mixedCase).toMatchObject({ ok: true, result: { booking_reference: OWN_OB } });
  });

  it("treats a booking with no guest email on record as owned by nobody", async () => {
    reservations.set(OWN_REF, { bookingId: OWN_REF, guestEmail: null });
    const result = await executeTool("get_reservation", { booking_reference: OWN_REF }, GUEST);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.result).toMatchObject({ found: false });
  });
});

describe("executeTool validation", () => {
  it("rejects get_payment_status without a booking reference", async () => {
    const result = await executeTool("get_payment_status", {}, GUEST);
    expect(result.ok).toBe(false);
  });

  it("returns an error result (not a throw) for unknown tools", async () => {
    const result = await executeTool("delete_all_bookings", {}, GUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Unknown tool");
  });

  it("treats escalate_to_human as a signal, not an executable tool", async () => {
    expect("execute" in TOOLS.escalate_to_human).toBe(false);
    const result = await executeTool("escalate_to_human", { reason: "guest asked" }, GUEST);
    expect(result.ok).toBe(false);
  });
});

describe("get_cancellation_policy", () => {
  it("states the Annex B tier and the no-show rule for each room", async () => {
    const result = await executeTool("get_cancellation_policy", { booking_reference: OWN_REF }, GUEST);
    expect(result.ok).toBe(true);
    const policy = (result as { ok: true; result: { policies: Record<string, unknown>[] } }).result.policies[0];
    expect(policy.tier).toBe("Standard");
    expect(policy.no_show).toBe("If you don't show up, the room price isn't refunded. The tourist tax is.");
  });
});

describe("get_reservation with an unverified email", () => {
  it("refuses to list bookings by email alone", async () => {
    const result = await executeTool("get_reservation", {}, UNVERIFIED);
    expect(result.ok).toBe(true);
    expect(result.ok && result.result).toMatchObject({ found: false });
    const text = JSON.stringify(result.ok && result.result);
    expect(text).toContain("booking reference");
    expect(text).not.toContain(OWN_REF);
    expect(text).not.toContain(OWN_OB);
  });

  it("still lists them when Chatwoot verified the email", async () => {
    const result = await executeTool("get_reservation", {}, GUEST);
    expect(result.ok && (result.result as { found: boolean }).found).toBe(true);
    expect(JSON.stringify(result.ok && result.result)).toContain(OWN_OB);
  });

  it("answers about a booking named by reference when the email matches", async () => {
    const result = await executeTool("get_reservation", { booking_reference: OWN_REF }, UNVERIFIED);
    expect(result).toMatchObject({ ok: true, result: { booking_reference: OWN_OB } });
  });

  it("refuses the short OB reference until the email is verified", async () => {
    reservations.set("OB-1111-1111", { bookingId: OWN_REF, guestEmail: "guest@example.com" });
    for (const tool of ["get_reservation", "get_payment_status", "get_cancellation_policy"] as const) {
      const result = await executeTool(tool, { booking_reference: OWN_OB }, UNVERIFIED);
      expect(result.ok && result.result).toMatchObject({ found: false });
    }
    const verified = await executeTool("get_reservation", { booking_reference: OWN_OB }, GUEST);
    expect(verified).toMatchObject({ ok: true, result: { booking_reference: OWN_OB } });
  });

  it("does not answer about someone else's booking by reference, verified or not", async () => {
    const result = await executeTool("get_reservation", { booking_reference: OTHER_REF }, UNVERIFIED);
    expect(JSON.stringify(result)).not.toContain("victim@example.com");
    expect(result).toMatchObject({ ok: true, result: { found: false } });
  });

  it("a verified flag without an email grants nothing", async () => {
    const result = await executeTool("get_reservation", {}, { guestEmail: null, guestEmailVerified: true });
    expect(result.ok && (result.result as { found: boolean }).found).toBe(false);
    expect(JSON.stringify(result.ok && result.result)).toContain("escalate_to_human");
  });
});
