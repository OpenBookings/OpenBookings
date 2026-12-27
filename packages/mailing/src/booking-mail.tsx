/** @jsxImportSource react */
import { BRAND_NAME } from "@openbookings/site-config";
import { REFUND_TIMING_LINE } from "@openbookings/pricing";
import type { ReactNode } from "react";
import { composeMail, type ActionMail } from "./compose";
import { formatStayDate, formatStayDates, mailCents } from "./format";
import { Heading, Para, Rows, Small, type MailRow } from "./layout";

/**
 * One booked room as the mail lists it. `guests` and the dates are plain text.
 * `nights` are what each night cost (cents, VAT included); `touristTaxLines`
 * are the charges the guest was shown at booking, in cents.
 */
export type MailRoom = {
  name: string;
  ratePlan: string;
  guests: string;
  /** "1 cot, 1 extra bed", paid at the hotel; null when the room has neither. */
  extras?: string | null;
  /** False for a non-refundable rate. */
  refundable: boolean;
  /** Null once the free-cancellation deadline has passed (or for a non-refundable rate). */
  freeCancellationUntil: string | null;
  nights: { date: string; priceCents: number }[];
  touristTaxLines: { label: string; amountCents: number }[];
};

/**
 * What the guest paid, in cents, as the booking stores it. `payAtPropertyCents`
 * is what they still owe the hotel for cots and extra beds: priced at
 * booking, paid at the hotel, never part of `totalCents`.
 */
export type MailMoney = { roomsCents: number; touristTaxCents: number; totalCents: number; payAtPropertyCents?: number };

const PAY_AT_PROPERTY_LABEL = "To pay at the hotel (cots and extra beds)";

/** The host's legal details, when they filled them in. The hotel is the seller of the stay. */
export type MailSeller = { legalName: string | null; vatNumber: string | null };

const euro = mailCents;

/** Lines of one group of facts. */
const lines = (...all: ReactNode[]) => all.filter(Boolean).map((line, i) => <span key={i}>{i > 0 && <br />}{line}</span>);

/**
 * Consecutive nights at the same price, as one line each: "Fri 12 Mar 2027 ·
 * 2 nights × €100.00". A discount spread over the stay can give every night
 * its own price, and then every night gets its own line.
 */
export function nightRuns(nights: { date: string; priceCents: number }[]): { label: string; amountCents: number }[] {
  const runs: { from: string; count: number; priceCents: number }[] = [];
  for (const n of nights) {
    const last = runs[runs.length - 1];
    if (last && last.priceCents === n.priceCents) last.count += 1;
    else runs.push({ from: n.date, count: 1, priceCents: n.priceCents });
  }
  return runs.map((r) => ({
    // Hard spaces: on a phone the line breaks after the date, not inside the sum.
    label: `${formatStayDate(r.from)} · ${r.count === 1 ? "1 night" : `${r.count} nights × ${euro(r.priceCents)}`.replaceAll(" ", "\u00a0")}`,
    amountCents: r.count * r.priceCents,
  }));
}

function roomRows(rooms: MailRoom[]): MailRow[] {
  return rooms.flatMap((r) => {
    const cancel = !r.refundable
      ? "Non-refundable"
      : r.freeCancellationUntil
        ? `Free cancellation until ${r.freeCancellationUntil}`
        : "Free cancellation period has passed";
    return [
      { label: r.name, kind: "room" as const },
      { label: [r.ratePlan, r.guests, r.extras].filter(Boolean).join(", "), kind: "note" as const },
      { label: cancel, kind: "terms" as const },
      ...nightRuns(r.nights).map((n) => ({ label: n.label, amount: euro(n.amountCents) })),
      ...r.touristTaxLines
        .filter((t) => t.amountCents > 0)
        .map((t) => ({ label: `Tourist tax (${t.label})`, amount: euro(t.amountCents) })),
    ];
  });
}

function totalRows(m: MailMoney): MailRow[] {
  const rows: MailRow[] = [{ label: "Rooms, incl. VAT", amount: euro(m.roomsCents), kind: "total" }];
  if (m.touristTaxCents > 0) rows.push({ label: "Tourist tax", amount: euro(m.touristTaxCents) });
  rows.push({ label: "Total paid", amount: euro(m.totalCents), kind: "grand" });
  if ((m.payAtPropertyCents ?? 0) > 0) rows.push({ label: PAY_AT_PROPERTY_LABEL, amount: euro(m.payAtPropertyCents ?? 0) });
  return rows;
}

function sellerLine(s: MailSeller): string | null {
  const parts = [s.legalName && `Provided by ${s.legalName}`, s.vatNumber && `VAT number ${s.vatNumber}`].filter(Boolean);
  return parts.length ? `${parts.join(", ")}.` : null;
}

// ─── The mails ─────────────────────────────────────────────────────────

export function guestBookingConfirmed(i: {
  propertyName: string;
  checkIn: string;
  checkOut: string;
  rooms: MailRoom[];
  money: MailMoney;
  seller: MailSeller;
  /** The short booking reference the guest's booking page shows. */
  reference: string;
  bookingUrl: string;
  /**
   * What leaving early and not showing up cost, and what happens to the
   * tourist tax, in the words of the rules the booking was made under
   * (`policyRuleLines`). The guest keeps them with the confirmation.
   */
  stayRules?: string[];
}): Promise<ActionMail> {
  const seller = sellerLine(i.seller);
  return composeMail({
    subject: `Booking confirmed: ${i.propertyName}`,
    preheader: `Your stay at ${i.propertyName} is confirmed.`,
    headline: "booking-confirmed",
    facts: [
      lines(<strong>{i.propertyName}</strong>, formatStayDates(i.checkIn, i.checkOut)),
      lines(`${euro(i.money.totalCents)} paid`, `Reference ${i.reference}`),
    ],
    button: { href: i.bookingUrl, label: "View your booking" },
    details: (
      <>
        <Heading>Price details</Heading>
        <Rows on="colour" rows={[...roomRows(i.rooms), ...totalRows(i.money)]} />
        {i.stayRules?.map((rule) => (
          <Small key={rule} on="colour">
            {rule}
          </Small>
        ))}
        {seller && <Small on="colour">{seller}</Small>}
        <Small on="colour">
          Prices include VAT.
          {i.money.touristTaxCents > 0 && " Tourist tax is collected for the local council."}
          {(i.money.payAtPropertyCents ?? 0) > 0 && " Cots and extra beds are paid at the hotel, not online."}
        </Small>
      </>
    ),
  });
}

export function guestOversoldRefunded(i: { propertyName: string; amount: string; searchUrl: string }): Promise<ActionMail> {
  return composeMail({
    subject: `Your booking at ${i.propertyName} could not be completed`,
    preheader: "The rooms were taken just before your payment arrived. You were refunded in full.",
    headline: "oversold",
    facts: [<strong>{i.propertyName}</strong>, `${i.amount} refunded in full`],
    button: { href: i.searchUrl, label: "Find another stay" },
    details: (
      <>
        <Para>Someone else booked the rooms just before your payment arrived.</Para>
        <Para>{REFUND_TIMING_LINE}</Para>
      </>
    ),
  });
}

export function hostNewBooking(i: {
  propertyName: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  rooms: MailRoom[];
  money: MailMoney;
  /** OpenBookings' application fee on this booking; 0 while it is switched off. */
  commissionCents: number;
  reference: string;
  reservationsUrl: string;
}): Promise<ActionMail> {
  const receive = euro(i.money.totalCents - i.commissionCents);
  const payout: MailRow[] = [
    ...(i.commissionCents > 0 ? [{ label: `${BRAND_NAME} commission`, amount: `−${euro(i.commissionCents)}` }] : []),
    { label: "You receive", amount: receive, kind: "grand" },
  ];
  return composeMail({
    subject: `New booking at ${i.propertyName}`,
    preheader: `${i.guestName} booked ${i.propertyName}.`,
    headline: "new-booking",
    facts: [
      lines(<strong>{i.guestName}</strong>, formatStayDates(i.checkIn, i.checkOut)),
      lines(`You receive ${receive}`, `Reference ${i.reference}`),
    ],
    button: { href: i.reservationsUrl, label: "Open reservations" },
    details: (
      <>
        <Heading>{i.propertyName}</Heading>
        <Rows on="colour" rows={[...roomRows(i.rooms), ...totalRows(i.money), ...payout]} />
        <Small on="colour">
          What you receive is before Stripe's processing fees.
          {(i.money.payAtPropertyCents ?? 0) > 0 && " Cots and extra beds are not in it: the guest pays those at the hotel."}
        </Small>
      </>
    ),
  });
}

/**
 * What happened to the money, as Stripe answered: `sent` went (or is on its
 * way), `failed` was refused and is still owed. Null for none of either.
 */
type RefundOutcome = { sent: string | null; failed?: string | null };

function refundLines(r: RefundOutcome): string[] {
  return [r.sent && `${r.sent} is on its way back.`, r.failed && `We couldn't refund ${r.failed} yet. We're on it.`].filter((l) => !!l) as string[];
}

/**
 * `refund` is what went back (null when nothing did), `refundFailed` what
 * Stripe refused and is still owed. `cancelsBooking`: every room is now cancelled.
 */
export function guestBookingCancelled(i: {
  propertyName: string;
  rooms: string[];
  refund: string | null;
  refundFailed?: string | null;
  cancelsBooking: boolean;
  bookingUrl: string;
}): Promise<ActionMail> {
  const refund = refundLines({ sent: i.refund, failed: i.refundFailed });
  return composeMail({
    subject: i.cancelsBooking ? `Booking cancelled: ${i.propertyName}` : `Rooms cancelled: ${i.propertyName}`,
    preheader: i.cancelsBooking ? `Your booking at ${i.propertyName} was cancelled.` : `Part of your booking at ${i.propertyName} was cancelled.`,
    headline: i.cancelsBooking ? "booking-cancelled" : "rooms-cancelled",
    facts: [<strong>{i.propertyName}</strong>, lines(...(refund.length ? refund : ["No refund is due under your cancellation terms."]))],
    button: { href: i.bookingUrl, label: "View your booking" },
    details: (
      <>
        <Para>Cancelled: {i.rooms.join(", ")}.</Para>
        {!i.cancelsBooking && <Para>The rest of your booking stands.</Para>}
        {i.refund && <Para>{REFUND_TIMING_LINE}</Para>}
        {i.refundFailed && <Para>You don't need to do anything.</Para>}
      </>
    ),
  });
}

/** Why a refund was made outside a cancellation. */
export type RefundIssuedReason = "no_show" | "early_departure" | "goodwill" | "retry";

const REFUND_INTRO: Record<RefundIssuedReason, (property: string) => string> = {
  no_show: (p) =>
    `${p} recorded that you didn't arrive. The room price isn't refunded, but you get back the tourist tax your booking's terms allow.`,
  early_departure: (p) =>
    `${p} recorded that you left early. You get back the tourist tax your booking's terms allow for the nights you didn't stay, and any room price the hotel chose to refund.`,
  goodwill: (p) => `${p} gave you a goodwill refund on your booking.`,
  retry: (p) => `We've sent the refund we owed you for your booking at ${p}.`,
};

/**
 * A refund made outside a cancellation: a no-show's tourist tax, an early departure, a goodwill
 * refund from the hotel, or a refund that failed before and went through now.
 * `refund` is what went (or is on its way), `refundFailed` what Stripe refused.
 */
export function guestRefundIssued(i: {
  propertyName: string;
  reason: RefundIssuedReason;
  refund: string | null;
  refundFailed?: string | null;
  bookingUrl: string;
}): Promise<ActionMail> {
  const amount = i.refund ?? i.refundFailed ?? "";
  return composeMail({
    subject: i.refund ? `Refund on its way: ${i.propertyName}` : `About your refund: ${i.propertyName}`,
    preheader: i.refund ? `${amount} is on its way back to you.` : `We couldn't refund ${amount} yet.`,
    headline: i.refund ? "refund-sent" : "refund-delayed",
    facts: [<strong>{i.propertyName}</strong>, lines(...refundLines({ sent: i.refund, failed: i.refundFailed }))],
    button: { href: i.bookingUrl, label: "View your booking" },
    details: (
      <>
        <Para>{REFUND_INTRO[i.reason](i.propertyName)}</Para>
        {i.refund && <Para>{REFUND_TIMING_LINE}</Para>}
        {i.refundFailed && <Para>You don't need to do anything.</Para>}
      </>
    ),
  });
}

export function hostBookingCancelled(i: {
  propertyName: string;
  guestName: string;
  rooms: string[];
  cancelsBooking: boolean;
  reservationsUrl: string;
}): Promise<ActionMail> {
  return composeMail({
    subject: i.cancelsBooking ? `Booking cancelled at ${i.propertyName}` : `Rooms cancelled at ${i.propertyName}`,
    preheader: `${i.cancelsBooking ? "A booking" : "Part of a booking"} at ${i.propertyName} was cancelled.`,
    headline: i.cancelsBooking ? "booking-cancelled" : "rooms-cancelled",
    facts: [lines(<strong>{i.guestName}</strong>, i.propertyName)],
    button: { href: i.reservationsUrl, label: "Open reservations" },
    details: (
      <>
        <Para>Cancelled: {i.rooms.join(", ")}.</Para>
        <Para>The cancelled rooms are available again.</Para>
      </>
    ),
  });
}

const DETAIL_MAX = 200;

/** What did not reach the channel manager (DeliveryFailureKind in @openbookings/db/apps). */
export type ChannelFailureKind = "new" | "cancelled" | "changed" | "reopened";

/** Subject, instruction and reason per failure, each naming what the hotel has to do by hand. */
function channelFailureCopy(kind: ChannelFailureKind, i: { reference: string; propertyName: string; appName: string }) {
  const app = i.appName;
  switch (kind) {
    case "cancelled":
      return {
        subject: `Cancellation of booking ${i.reference} didn't reach ${app}`,
        preheader: `Booking ${i.reference} at ${i.propertyName} is cancelled, but your channel manager may still hold it.`,
        todo: "Cancel it by hand in your channel manager or PMS.",
        why: `The booking is cancelled, but the cancellation didn't reach ${app}, so your channel manager or PMS may still hold the room. Check the connection with ${app} too.`,
      };
    case "changed":
      return {
        subject: `Change to booking ${i.reference} didn't reach ${app}`,
        preheader: `The latest change to booking ${i.reference} at ${i.propertyName} is not in your channel manager yet.`,
        todo: "Update it by hand in your channel manager or PMS.",
        why: `The booking changed, but the latest change didn't reach ${app}. Check the connection with ${app} too.`,
      };
    case "reopened":
      return {
        subject: `Reopened booking ${i.reference} isn't in ${app}`,
        preheader: `Booking ${i.reference} at ${i.propertyName} was reopened after ${app} received its cancellation.`,
        todo: "Add it again by hand in your channel manager or PMS.",
        why: `The booking was reopened after ${app} received its cancellation, and ${app} can't take a cancellation back.`,
      };
    default:
      return {
        subject: `Booking ${i.reference} didn't reach ${app}`,
        preheader: `Booking ${i.reference} at ${i.propertyName} is not in your channel manager yet.`,
        todo: "Add it by hand in your channel manager or PMS.",
        why: `The booking is confirmed and paid, but it isn't in your channel manager or PMS yet. Check the connection with ${app} too.`,
      };
  }
}

/**
 * A booking (or its latest change, cancellation or reopening) never reached
 * the hotel's channel manager. `detail` is the app's own words for why:
 * untrusted text, shortened, and never part of the subject.
 */
export function hostChannelDeliveryFailed(i: {
  propertyName: string;
  reference: string;
  appName: string;
  checkIn: string;
  checkOut: string;
  bookingUrl: string;
  detail?: string | null;
  /** What did not get there; "new" when not given. */
  failure?: ChannelFailureKind;
}): Promise<ActionMail> {
  const detail = i.detail?.trim().slice(0, DETAIL_MAX);
  const copy = channelFailureCopy(i.failure ?? "new", i);
  return composeMail({
    subject: copy.subject,
    preheader: copy.preheader,
    headline: "delivery-failed",
    facts: [lines(<strong>Booking {i.reference}</strong>, i.propertyName, formatStayDates(i.checkIn, i.checkOut)), copy.todo],
    button: { href: i.bookingUrl, label: "Open reservations" },
    details: (
      <>
        <Para>{copy.why}</Para>
        {detail && (
          <Para>
            {i.appName} said: {detail}
          </Para>
        )}
      </>
    ),
  });
}
