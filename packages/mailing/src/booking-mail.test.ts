import { expect, test } from "bun:test";
import {
  formatStayDate,
  formatStayDates,
  guestBookingCancelled,
  guestBookingConfirmed,
  guestOversoldRefunded,
  hostBookingCancelled,
  hostChannelDeliveryFailed,
  guestRefundIssued,
  hostNewBooking,
} from "./index";
import { EARLY_DEPARTURE_LINE, NO_SHOW_LINE, TOURIST_TAX_LINE } from "@openbookings/pricing";
import { readable } from "./test-html";
import type { ActionMail } from "./index";

/** One mail, its html as it reads. */
async function read<I>(compose: (input: I) => Promise<ActionMail>, input: I): Promise<ActionMail> {
  const { subject, html } = await compose(input);
  return { subject, html: readable(html) };
}

const EVIL = "<b>&";
const rooms = [
  {
    name: "Deluxe <Room>",
    ratePlan: "Flexible",
    guests: "2 guests",
    refundable: true,
    freeCancellationUntil: "Fri 5 Mar 2027",
    nights: [
      { date: "2027-03-12", priceCents: 10_000 },
      { date: "2027-03-13", priceCents: 10_000 },
    ],
    touristTaxLines: [{ label: "€3.00 per person per night", amountCents: 1_200 }],
  },
  {
    name: "Garden Suite",
    ratePlan: "Non-refundable",
    guests: "1 guest",
    refundable: false,
    freeCancellationUntil: null,
    nights: [
      { date: "2027-03-12", priceCents: 4_950 },
      { date: "2027-03-13", priceCents: 5_050 },
    ],
    touristTaxLines: [],
  },
];
const stay = { checkIn: "2027-03-12", checkOut: "2027-03-14" };
// €300 of rooms + €12 tourist tax.
const money = { roomsCents: 30000, touristTaxCents: 1200, totalCents: 31200 };
const seller = { legalName: "Evil & Sons <BV>", vatNumber: "NL123456789B01" };
const mails = {
  confirmed: await read(guestBookingConfirmed, {
    propertyName: EVIL,
    ...stay,
    rooms,
    money,
    seller,
    reference: "AB12CD34",
    bookingUrl: "https://web.test/bookings/b1",
    stayRules: [EARLY_DEPARTURE_LINE, TOURIST_TAX_LINE, NO_SHOW_LINE],
  }),
  oversold: await read(guestOversoldRefunded, { propertyName: EVIL, amount: "€300.00", searchUrl: "https://web.test/search" }),
  hostNew: await read(hostNewBooking, { propertyName: EVIL, guestName: EVIL, ...stay, rooms, money, commissionCents: 1350, reference: "AB12CD34", reservationsUrl: "https://biz.test/r" }),
  cancelled: await read(guestBookingCancelled, { propertyName: EVIL, rooms: ["Deluxe <Room>"], refund: "€100.00", cancelsBooking: true, bookingUrl: "https://web.test/bookings/b1" }),
  hostCancelled: await read(hostBookingCancelled, { propertyName: EVIL, guestName: EVIL, rooms: ["Deluxe <Room>"], cancelsBooking: true, reservationsUrl: "https://biz.test/r" }),
  refundIssued: await read(guestRefundIssued, { propertyName: EVIL, reason: "goodwill", refund: "€20.00", bookingUrl: "https://web.test/bookings/b1" }),
};

test("every composer escapes the property name", async () => {
  for (const [name, mail] of Object.entries(mails)) {
    expect(mail.html, name).toContain("&lt;b&gt;&amp;");
    expect(mail.html, name).not.toContain("<b>&");
  }
});

test("guest and host names and room names are escaped", async () => {
  expect(mails.hostNew.html).toContain("Deluxe &lt;Room&gt;");
  expect(mails.hostNew.html).not.toContain("Deluxe <Room>");
  expect(mails.hostCancelled.html).not.toContain("<b>&");
});

test("the confirmation lists every room and links to the booking", async () => {
  expect(mails.confirmed.subject).toBe("Booking confirmed: <b>&");
  expect(mails.confirmed.html).toContain("Garden Suite");
  expect(mails.confirmed.html).toContain("Deluxe &lt;Room&gt;");
  expect(mails.confirmed.html).toContain("https://web.test/bookings/b1");
  expect(mails.confirmed.html).toContain("Fri 12 Mar 2027 – Sun 14 Mar 2027");
  expect(mails.confirmed.html).toContain(">Non-refundable<");
  expect(mails.confirmed.html).toContain("Free cancellation until Fri 5 Mar 2027");
});

test("the confirmation says, before the stay, what leaving early and not showing up cost", async () => {
  for (const line of [EARLY_DEPARTURE_LINE, TOURIST_TAX_LINE, NO_SHOW_LINE]) {
    expect(mails.confirmed.html).toContain(line);
  }
});

test("a no-show refund says the room price is kept and the tourist tax isn't", async () => {
  const noShow = await read(guestRefundIssued, { propertyName: "Hotel", reason: "no_show", refund: "€6.00", bookingUrl: "https://web.test/b" });
  expect(noShow.html).toContain("didn't arrive");
  expect(noShow.html).toContain("tourist tax");
});

test("dates come from the string, never from local time", async () => {
  expect(formatStayDate("2027-01-01")).toBe("Fri 1 Jan 2027");
  expect(formatStayDate("2027-12-31")).toBe("Fri 31 Dec 2027");
  expect(formatStayDates("2026-12-30", "2027-01-02")).toBe("Wed 30 Dec 2026 – Sat 2 Jan 2027");
});

test("nights priced with cents show to the cent", async () => {
  const priced = [{ ...rooms[0]!, nights: [{ date: "2027-03-12", priceCents: 9_325 }, { date: "2027-03-13", priceCents: 9_325 }] }];
  const { html } = await read(guestBookingConfirmed, {
    propertyName: "Hotel",
    ...stay,
    rooms: priced,
    money: { roomsCents: 18_650, touristTaxCents: 0, totalCents: 123_450 },
    seller: { legalName: null, vatNumber: null },
    reference: "AB12CD34",
    bookingUrl: "https://web.test/b",
  });
  expect(html).toContain("2 nights × €93.25");
  expect(html).toContain("€186.50");
  // Two decimals even on whole euros, and a thousands comma.
  expect(html).toContain("€1,234.50");
});

test("a partial cancellation does not say the booking was cancelled", async () => {
  const part = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A"], refund: "€50.00", cancelsBooking: false, bookingUrl: "https://web.test/b" });
  expect(part.html).toContain('alt="Rooms cancelled."');
  expect(part.html).toContain("The rest of your booking stands.");
  expect(part.subject).toBe("Rooms cancelled: Hotel");
  const host = await read(hostBookingCancelled, { propertyName: "Hotel", guestName: "G", rooms: ["A"], cancelsBooking: false, reservationsUrl: "https://biz.test/r" });
  expect(host.subject).toBe("Rooms cancelled at Hotel");
});

test("no refund says so instead of the statement line", async () => {
  const none = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A"], refund: null, cancelsBooking: true, bookingUrl: "https://web.test/b" });
  expect(none.html).toContain("No refund is due under your cancellation terms.");
  expect(none.html).not.toContain("statement");
});

test("the confirmation itemises each room's nights and tourist tax", async () => {
  const html = mails.confirmed.html;
  // Same-price nights collapse into one line; different prices each get their own.
  expect(html).toContain("Fri 12 Mar 2027 · 2 nights × €100.00");
  expect(html).toContain("€200.00");
  expect(html).toContain("Fri 12 Mar 2027 · 1 night");
  expect(html).toContain("€49.50");
  expect(html).toContain("Sat 13 Mar 2027 · 1 night");
  expect(html).toContain("€50.50");
  expect(html).toContain("Tourist tax (€3.00 per person per night)");
  expect(html).toContain("€12.00");
});

test("the confirmation totals the rooms incl. VAT, the tourist tax and what was paid", async () => {
  const html = mails.confirmed.html;
  expect(html).toContain("Rooms, incl. VAT");
  expect(html).toContain("€300.00");
  expect(html).toContain("Total paid");
  expect(html).toContain("€312.00");
  expect(html).toContain("AB12CD34");
});

test("the guest sees who provides the stay, escaped, and never the commission", async () => {
  expect(mails.confirmed.html).toContain("Evil &amp; Sons &lt;BV&gt;");
  expect(mails.confirmed.html).toContain("NL123456789B01");
  expect(mails.confirmed.html).not.toContain("Evil & Sons <BV>");
  expect(mails.confirmed.html.toLowerCase()).not.toContain("commission");
});

test("without legal details there is no provider line", async () => {
  const plain = await read(guestBookingConfirmed, { propertyName: "Hotel", ...stay, rooms, money, seller: { legalName: null, vatNumber: null }, reference: "AB12CD34", bookingUrl: "https://web.test/b" });
  expect(plain.html).not.toContain("Provided by");
  expect(plain.html).not.toContain("VAT number");
});

test("a stay without tourist tax has no tourist tax total", async () => {
  const noTax = await read(guestBookingConfirmed, {
    propertyName: "Hotel",
    ...stay,
    rooms: [rooms[1]!],
    money: { roomsCents: 10000, touristTaxCents: 0, totalCents: 10000 },
    seller: { legalName: null, vatNumber: null },
    reference: "AB12CD34",
    bookingUrl: "https://web.test/b",
  });
  expect(noTax.html).not.toContain("Tourist tax");
});

test("the host sees the commission and what they receive", async () => {
  const html = mails.hostNew.html;
  expect(html).toContain("OpenBookings commission");
  expect(html).toContain("−€13.50");
  expect(html).toContain("You receive");
  expect(html).toContain("€298.50");
});

test("with the commission off the host has no commission line", async () => {
  const off = await read(hostNewBooking, { propertyName: "Hotel", guestName: "G", ...stay, rooms, money, commissionCents: 0, reference: "AB12CD34", reservationsUrl: "https://biz.test/r" });
  expect(off.html).not.toContain("OpenBookings commission");
  expect(off.html).toContain("You receive");
  expect(off.html).toContain("€312.00");
});

test("tourist tax labels are escaped", async () => {
  const evil = await read(guestBookingConfirmed, {
    propertyName: "Hotel",
    ...stay,
    rooms: [{ ...rooms[0]!, touristTaxLines: [{ label: EVIL, amountCents: 100 }] }],
    money,
    seller: { legalName: null, vatNumber: null },
    reference: "AB12CD34",
    bookingUrl: "https://web.test/b",
  });
  expect(evil.html).toContain("Tourist tax (&lt;b&gt;&amp;)");
});

test("a refundable room booked inside its window is not called non-refundable", async () => {
  const late = await read(guestBookingConfirmed, {
    propertyName: "Hotel",
    ...stay,
    rooms: [{ ...rooms[0], freeCancellationUntil: null }],
    money,
    seller,
    reference: "AB12CD34",
    bookingUrl: "https://web.test/b",
  });
  expect(late.html).toContain("Free cancellation period has passed");
  expect(late.html.toLowerCase()).not.toContain("non-refundable");
});

test("cots and extra beds show on the room and as what is left to pay at the hotel", async () => {
  const withExtras = { ...money, payAtPropertyCents: 2500 };
  const extrasRooms = [{ ...rooms[0], guests: "2 guests, 1 infant", extras: "1 cot, 1 extra bed" }];
  const guest = await read(guestBookingConfirmed, { propertyName: "Hotel", ...stay, rooms: extrasRooms, money: withExtras, seller, reference: "AB12CD34", bookingUrl: "https://web.test/b" });
  const host = await read(hostNewBooking, { propertyName: "Hotel", guestName: "G", ...stay, rooms: extrasRooms, money: withExtras, commissionCents: 1350, reference: "AB12CD34", reservationsUrl: "https://biz.test/r" });
  for (const mail of [guest, host]) {
    expect(mail.html).toContain("2 guests, 1 infant, 1 cot, 1 extra bed");
    expect(mail.html).toContain("To pay at the hotel (cots and extra beds)");
    expect(mail.html).toContain("€25.00");
    // Below what was paid online, never added to it.
    expect(mail.html.indexOf("To pay at the hotel")).toBeGreaterThan(mail.html.indexOf("Total paid"));
    expect(mail.html).toContain("€312.00");
  }
  // The host still receives the online payment less commission: €312 − €13.50.
  expect(host.html).toContain("€298.50");
});

test("no pay-at-hotel row without cots or extra beds", async () => {
  expect(mails.confirmed.html).not.toContain("To pay at the hotel");
  expect(mails.hostNew.html).not.toContain("To pay at the hotel");
});

test("a cancellation refund that went says it is on its way", async () => {
  const sent = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A"], refund: "€50.00", cancelsBooking: true, bookingUrl: "https://web.test/b" });
  expect(sent.html).toContain("€50.00 is on its way back.");
  expect(sent.html).not.toContain("couldn't refund");
});

test("a cancellation refund Stripe refused is not promised", async () => {
  const failed = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A"], refund: null, refundFailed: "€50.00", cancelsBooking: true, bookingUrl: "https://web.test/b" });
  expect(failed.html).toContain("We couldn't refund €50.00 yet. We're on it.");
  expect(failed.html).not.toContain("on its way");
  expect(failed.html).not.toContain("No refund is due");
  const sentOnly = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A"], refund: "€50.00", cancelsBooking: true, bookingUrl: "https://web.test/b" });
  expect(failed.html).toContain("You don't need to do anything.");
  expect(sentOnly.html).not.toContain("You don't need to do anything.");
  // Part went, part did not: both are said.
  const mixed = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A", "B"], refund: "€30.00", refundFailed: "€20.00", cancelsBooking: true, bookingUrl: "https://web.test/b" });
  expect(mixed.html).toContain("on its way");
  expect(mixed.html).toContain("We couldn't refund");
});

test("a refund outside a cancellation names why and how much", async () => {
  const early = await read(guestRefundIssued, { propertyName: "Hotel", reason: "early_departure", refund: "€120.00", bookingUrl: "https://web.test/b" });
  expect(early.subject).toBe("Refund on its way: Hotel");
  expect(early.html).toContain("left early");
  expect(early.html).toContain("€120.00");
  const refused = await read(guestRefundIssued, { propertyName: "Hotel", reason: "goodwill", refund: null, refundFailed: "€20.00", bookingUrl: "https://web.test/b" });
  expect(refused.subject).toBe("About your refund: Hotel");
  expect(refused.html).toContain("We couldn't refund");
  expect(refused.html).not.toContain("on its way");
  expect(refused.html).toContain("You don't need to do anything.");
});

test("refund mails give the same timing as the booking page", async () => {
  expect(mails.oversold.html).toContain("within 5 to 10 business days");
  expect(mails.refundIssued.html).toContain("within 5 to 10 business days");
  const cancelled = await read(guestBookingCancelled, { propertyName: "Hotel", rooms: ["A"], refund: "€50.00", cancelsBooking: true, bookingUrl: "https://web.test/b" });
  expect(cancelled.html).toContain("within 5 to 10 business days");
});

const failedInput = { propertyName: "Hotel", reference: "OB-B7B0-2A1C", appName: "SiteMinder", checkIn: "2027-03-11", checkOut: "2027-03-13", bookingUrl: "https://biz.test/r" };

test("the channel failure mail names the booking, the dates and links to the console", async () => {
  const mail = await read(hostChannelDeliveryFailed, failedInput);
  expect(mail.subject).toBe("Booking OB-B7B0-2A1C didn't reach SiteMinder");
  expect(mail.html).toContain("OB-B7B0-2A1C");
  expect(mail.html).toContain("Thu 11 Mar 2027");
  expect(mail.html).toContain("Sat 13 Mar 2027");
  expect(mail.html).toContain("confirmed and paid");
  expect(mail.html).toContain("isn't in your channel manager or PMS yet");
  expect(mail.html).toContain("by hand");
  expect(mail.html).toContain("https://biz.test/r");
});

test("the channel failure mail words the instruction by what did not get there", async () => {
  const cancelled = await read(hostChannelDeliveryFailed, { ...failedInput, failure: "cancelled" });
  expect(cancelled.subject).toBe("Cancellation of booking OB-B7B0-2A1C didn't reach SiteMinder");
  expect(cancelled.html).toContain("the cancellation didn't reach SiteMinder");
  expect(cancelled.html).toContain("Cancel it by hand in your channel manager or PMS.");
  expect(cancelled.html).not.toContain("confirmed and paid");

  const changed = await read(hostChannelDeliveryFailed, { ...failedInput, failure: "changed" });
  expect(changed.subject).toBe("Change to booking OB-B7B0-2A1C didn't reach SiteMinder");
  expect(changed.html).toContain("the latest change didn't reach SiteMinder");
  expect(changed.html).toContain("Update it by hand in your channel manager or PMS.");

  const reopened = await read(hostChannelDeliveryFailed, { ...failedInput, failure: "reopened" });
  expect(reopened.subject).toBe("Reopened booking OB-B7B0-2A1C isn't in SiteMinder");
  expect(reopened.html).toContain("was reopened after SiteMinder received its cancellation");
  expect(reopened.html).toContain("Add it again by hand in your channel manager or PMS.");

  expect((await read(hostChannelDeliveryFailed, { ...failedInput, failure: "new" })).subject).toBe((await read(hostChannelDeliveryFailed, failedInput)).subject);
});

test("the app's detail is escaped, shortened and kept out of the subject", async () => {
  const mail = await read(hostChannelDeliveryFailed, { ...failedInput, detail: `<script>x</script>${"a".repeat(500)}` });
  expect(mail.html).toContain("&lt;script&gt;");
  expect(mail.html).not.toContain("<script>");
  expect(mail.html).not.toContain("a".repeat(201));
  expect(mail.subject).not.toContain("script");
  expect((await read(hostChannelDeliveryFailed, { ...failedInput, detail: null })).html).not.toContain("SiteMinder said");
});

test("the key facts come before the button", async () => {
  const before = (html: string, button: string, facts: string[]) => {
    for (const fact of facts) {
      expect(html.indexOf(fact), fact).toBeGreaterThan(-1);
      expect(html.indexOf(fact), fact).toBeLessThan(html.indexOf(`>${button}<`));
    }
  };
  before(mails.confirmed.html, "View your booking", ["Fri 12 Mar 2027 – Sun 14 Mar 2027", "€312.00 paid", "Reference AB12CD34"]);
  before(mails.hostNew.html, "Open reservations", ["Fri 12 Mar 2027 – Sun 14 Mar 2027", "You receive €298.50", "Reference AB12CD34"]);
  before(mails.cancelled.html, "View your booking", ["€100.00 is on its way back."]);
  before(mails.oversold.html, "Find another stay", ["€300.00 refunded in full"]);
});

test("only a confirmed booking and a new one get the colour look", () => {
  for (const [name, m] of Object.entries(mails)) {
    const colour = name === "confirmed" || name === "hostNew";
    expect(m.html.includes("#6d2236"), name).toBe(colour);
    // the night's light grey can't be read on the colour look's cream
    expect(m.html.includes("#b4b6c9"), name).toBe(!colour);
  }
});
