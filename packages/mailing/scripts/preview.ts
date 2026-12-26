/**
 * Writes the emails of this package to out/preview, to look at in a browser:
 *
 *   bun run preview
 *
 * Every name and amount is made up. The headlines show once they are on the CDN.
 * EMAIL_PICTURES_URL can be a local folder here: file:///path/to/pictures.
 */
import { EARLY_DEPARTURE_LINE, NO_SHOW_LINE, statementOfReasons, TOURIST_TAX_LINE } from "@openbookings/pricing";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as mail from "../src";

const url = "https://openbookings.co/preview";
const propertyName = "Canal Lantern";
const guestName = "Anna de Vries";
const stay = { checkIn: "2027-03-12", checkOut: "2027-03-14" };
const booking = {
  propertyName,
  ...stay,
  reference: "OB-B7B0-2A1C",
  rooms: [
    {
      name: "Classic Double",
      ratePlan: "Flexible with breakfast",
      guests: "2 adults, 1 infant",
      extras: "1 cot",
      refundable: true,
      freeCancellationUntil: "Thu 11 Mar 2027, 15:00 (property's local time)",
      nights: [
        { date: "2027-03-12", priceCents: 10_000 },
        { date: "2027-03-13", priceCents: 10_000 },
      ],
      touristTaxLines: [{ label: "€3.00 per person per night", amountCents: 1_200 }],
    },
    {
      name: "Garden Suite",
      ratePlan: "Saver",
      guests: "1 adult",
      refundable: false,
      freeCancellationUntil: null,
      nights: [
        { date: "2027-03-12", priceCents: 14_950 },
        { date: "2027-03-13", priceCents: 15_050 },
      ],
      touristTaxLines: [{ label: "€3.00 per person per night", amountCents: 600 }],
    },
  ],
  money: { roomsCents: 50_000, touristTaxCents: 1_800, totalCents: 51_800, payAtPropertyCents: 1_500 },
};
const cancelled = { propertyName, rooms: ["Garden Suite"], bookingUrl: url };
const review = { propertyName, checkOutDate: stay.checkOut, reviewUrl: url, optOutUrl: `${url}/stop`, closesAt: new Date("2027-04-13") };
const notice = { itemKind: "review" as const, audience: "guest" as const, propertyName, pageUrl: url };
const removed = { state: "removed" as const, rules: ["abuse" as const], note: null, decidedAt: null, illegal: false, trigger: "report" as const };
const held = { state: "held" as const, deadline: new Date(), publishesAtDeadline: true, rules: ["abuse" as const], checkRan: true };
const failure = { propertyName, ...stay, reference: booking.reference, appName: "SiteMinder", bookingUrl: url };

const previews: Record<string, Promise<mail.ActionMail>> = {
  "booking-confirmed": mail.guestBookingConfirmed({
    ...booking,
    seller: { legalName: "Canal Lantern B.V.", vatNumber: "NL000000000B00" },
    bookingUrl: url,
    stayRules: [EARLY_DEPARTURE_LINE, TOURIST_TAX_LINE, NO_SHOW_LINE],
  }),
  "booking-new-host": mail.hostNewBooking({ ...booking, guestName, commissionCents: 2_250, reservationsUrl: url }),
  oversold: mail.guestOversoldRefunded({ propertyName, amount: "€518.00", searchUrl: url }),
  "booking-cancelled": mail.guestBookingCancelled({ ...cancelled, refund: "€212.00", cancelsBooking: true }),
  "rooms-cancelled-no-refund": mail.guestBookingCancelled({ ...cancelled, refund: null, cancelsBooking: false }),
  "booking-cancelled-host": mail.hostBookingCancelled({ propertyName, guestName, rooms: ["Garden Suite"], cancelsBooking: true, reservationsUrl: url }),
  "refund-sent": mail.guestRefundIssued({ propertyName, reason: "early_departure", refund: "€120.00", bookingUrl: url }),
  "refund-delayed": mail.guestRefundIssued({ propertyName, reason: "goodwill", refund: null, refundFailed: "€20.00", bookingUrl: url }),
  "delivery-failed": mail.hostChannelDeliveryFailed({ ...failure, detail: "Room type not mapped" }),
  "sign-in": mail.signInLinkMail({ url: `${url}?token=${"a1b2c3d4".repeat(8)}`, email: "anna@example.com", expiresInMinutes: 15 }),
  "review-invitation": mail.guestReviewInvitation(review),
  "review-reminder": mail.guestReviewReminder(review),
  "review-posted": mail.guestReviewPosted({ propertyName, manageUrl: url }),
  "review-replied": mail.guestReviewReplied({ propertyName, replyBody: "Thank you, Anna.\nThe canal boat is still there.", manageUrl: url, settingsUrl: url }),
  "not-arrived-host": mail.hostUnconfirmedStays({
    propertyName,
    stays: [{ guestName, checkInDate: stay.checkIn, checkOutDate: stay.checkOut }],
    invitesAt: "Mon 15 Mar, 11:00",
    reservationsUrl: url,
  }),
  "review-removed": mail.moderationRemovedNotice({ ...notice, statement: statementOfReasons(removed, "review") }),
  "review-held": mail.moderationHeldNotice({ ...notice, statement: statementOfReasons(held, "review") }),
  "review-restored": mail.moderationRestoredNotice(notice),
  "report-received": mail.reportReceived({ propertyName, itemKind: "review", reason: "abuse" }),
  "report-kept": mail.reportOutcome({ upheld: false, propertyName }),
};

const out = join(import.meta.dir, "../out/preview");
mkdirSync(out, { recursive: true });
for (const [name, message] of Object.entries(previews)) writeFileSync(join(out, `${name}.html`), (await message).html);
console.log(`${Object.keys(previews).length} emails in ${out}`);
