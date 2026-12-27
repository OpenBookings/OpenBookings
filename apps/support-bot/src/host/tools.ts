import { z } from "zod";
import { bookingReference } from "@openbookings/db/booking-reference";
import { getPaymentSummary } from "@openbookings/stripe";
import type { AgentProfile } from "../agent/loop";
import {
  buildToolSchemas,
  cardArgs,
  escalateArgs,
  ResultWithFacts,
  runTool,
  searchHelpArgs,
  type ToolDefinition,
} from "../agent/tools";
import { euros, paymentView } from "../amounts";
import { getKnowledge, searchHelp } from "../knowledge";
import { HOST_SYSTEM_PROMPT, helpContentsNote } from "./prompt";
import { hostButtons } from "./actions";
import { findHostBooking, HOST_BOOKINGS_LIMIT, listHostBookings, type HostBooking } from "./queries";
import { policyView } from "../policy-view";

/**
 * Tool registry for host tickets. Same authorization model as the guest
 * tools: **no tool takes the host's identity as an argument**. Whose
 * properties a lookup may touch comes from `HostToolContext`, derived on the
 * server from the HMAC-verified Chatwoot contact; every query enforces it in
 * SQL.
 */

export type HostToolContext = {
  /** Business user id from the Chatwoot contact identifier; null if missing. */
  hostUserId: string | null;
  /**
   * The organization of the support ticket, read server-side from
   * support_tickets by conversation id; null when there is no ticket row.
   * Booking lookups stay inside it and return nothing when it is null.
   */
  organizationId: string | null;
};

/** Missing and out-of-scope must look the same, or the tool leaks existence. */
const NO_MATCHING_BOOKING = {
  found: false,
  note: "No booking with that reference on this host's properties. Ask the host to check the reference shown on the booking.",
} as const;

const AMBIGUOUS_BOOKING = {
  found: false,
  note: "More than one booking starts with that reference. Ask the host for a few more characters.",
} as const;

const NO_VERIFIED_HOST = {
  found: false,
  note: "This conversation has no verified host account attached, so booking data cannot be looked up. Call escalate_to_human.",
} as const;

function bookingView(b: HostBooking) {
  return {
    booking_reference: bookingReference(b.booking_id),
    status: b.status,
    check_in_date: b.check_in_date,
    check_out_date: b.check_out_date,
    property: b.property_name,
    guest_name: b.guest_name,
    total: euros(b.total_cents),
    rooms_total: euros(b.rooms_total_cents),
    tourist_tax: euros(b.tourist_tax_cents),
    commission: euros(b.commission_cents),
    currency: b.currency,
    created_at: b.created_at,
    cancelled_at: b.cancelled_at,
    cancellation_reason: b.cancellation_reason,
    has_payment: Boolean(b.stripe_payment_intent_id),
    buttons_for_host: hostButtons(b, new Date()),
    rooms: b.rooms.map((room) => ({
      room: room.room_name,
      rate_plan: room.rate_plan_name,
      cancellation: policyView(room, b.timezone, b.confirmed_at, new Date()),
      adults: room.adults,
      children: room.children,
      nights: room.total_nights,
      stay_total: euros(room.stay_total_cents),
      pay_at_property: euros(room.pay_at_property_cents),
    })),
  };
}

const getBookingArgs = z.object({
  booking_reference: z
    .string()
    .optional()
    .describe("The booking reference, e.g. OB-B7B0-2A1C (the full booking UUID also works). Omit it to search by guest_name or stay_date, or to list recent bookings."),
  guest_name: z.string().trim().min(2).max(100).optional().describe("The guest's name or part of it, when the host gives no reference."),
  stay_date: z
    .string()
    .refine((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toJSON()?.slice(0, 10) === d, "Must be a real date, YYYY-MM-DD")
    .optional()
    .describe("A date of the stay (arrival, departure or in between) as YYYY-MM-DD, when the host gives no reference."),
});

const bookingRefArgs = z.object({
  booking_reference: z.string().describe("The booking reference, e.g. OB-B7B0-2A1C (the full booking UUID also works)."),
});

export const HOST_TOOLS = {
  get_booking: {
    description:
      "Look up one of the host's bookings by reference, or, without one, by guest name and/or a date of the stay. With no arguments it lists their most recent bookings. Lookups are automatically limited to the properties this host can access. Returns status, dates, guest name, amounts, rooms, the cancellation rules that booking was made under, and the buttons the host still has for it.",
    schema: getBookingArgs,
    execute: async (args: z.infer<typeof getBookingArgs>, ctx: HostToolContext) => {
      if (!ctx.hostUserId) return NO_VERIFIED_HOST;
      if (args.booking_reference) {
        const match = await findHostBooking(ctx.hostUserId, ctx.organizationId, args.booking_reference);
        if (match.kind === "ambiguous") return AMBIGUOUS_BOOKING;
        return match.kind === "found" ? { found: true, booking: bookingView(match.booking) } : NO_MATCHING_BOOKING;
      }
      const searching = Boolean(args.guest_name || args.stay_date);
      const rows = await listHostBookings(ctx.hostUserId, ctx.organizationId, {
        guestName: args.guest_name,
        stayDate: args.stay_date,
      });
      if (rows.length === 0) {
        return {
          found: false,
          note: searching
            ? "No booking on this host's properties matches that name and date. Ask the host to check them, or for the reference shown on the booking."
            : "No bookings on this host's properties yet.",
        };
      }
      return {
        found: true,
        bookings: rows.map(bookingView),
        ...(rows.length === HOST_BOOKINGS_LIMIT
          ? { note: `Only the ${HOST_BOOKINGS_LIMIT} most recently made are listed; there may be more. If the right one isn't here, ask for the reference.` }
          : {}),
      };
    },
  },
  get_payment_status: {
    description:
      "Look up the guest payment for one of the host's bookings: status, amount and refunds. Identify the booking by reference. This is the guest's payment, not the host's payout.",
    schema: bookingRefArgs,
    execute: async (args: z.infer<typeof bookingRefArgs>, ctx: HostToolContext) => {
      if (!ctx.hostUserId) return NO_VERIFIED_HOST;
      const match = await findHostBooking(ctx.hostUserId, ctx.organizationId, args.booking_reference);
      if (match.kind === "ambiguous") return AMBIGUOUS_BOOKING;
      if (match.kind === "none") return NO_MATCHING_BOOKING;
      const b = match.booking;
      if (!b.stripe_payment_intent_id || !b.stripe_account_id) {
        return { found: false, note: "This booking has no payment on record yet." };
      }
      const summary = await getPaymentSummary(b.stripe_payment_intent_id, b.stripe_account_id);
      if (!summary) return { found: false, note: "No payment found for that booking." };
      return new ResultWithFacts(paymentView(summary), summary);
    },
  },
  search_help: {
    description:
      "Search the OpenBookings Business help docs, the Host Agreement and the Privacy notice for hosts: how to use the app (rates, availability, rooms, bookings, reviews, users), getting paid and commission, disputes, limits, the host's contractual rights and duties, and what OpenBookings keeps about the people using the console. Call it for any question about how the app or OpenBookings works, before answering. Not for a specific booking: use the booking tools for that. Write the query in English.",
    schema: searchHelpArgs,
    execute: async (args: z.infer<typeof searchHelpArgs>) => searchHelp(getKnowledge().host, args.query),
  },
  point_to_stripe: {
    description:
      "Answer any question about payouts with the fixed Stripe message: payouts live in the host's own Stripe account, which you can't see. Covers when or how much they are paid, a payout that is missing, late or short, what they receive for a booking, payout transactions, and the bank account payouts go to. The host then gets a button to speak to a person, or to close the ticket. If the message also asks something else you can answer, put that answer in reply.",
    schema: cardArgs,
  },
  escalate_to_human: {
    description:
      "Hand the ticket to the OpenBookings support team. Call this when the host asks for a person, when they need something done that they can't do in the app themselves, when an amount is wrong, when the app shows an error, or when you have searched (also with other words) and still cannot answer. Not for changes the help docs show the host how to make: explain those instead, and not for payouts: use point_to_stripe. Pass a short reason summarizing what the host needs, and in reply anything you can already answer.",
    schema: escalateArgs,
  },
} satisfies Record<string, ToolDefinition<HostToolContext>>;

export const HOST_AGENT: AgentProfile<HostToolContext> = {
  name: "host",
  systemPrompt: HOST_SYSTEM_PROMPT,
  reference: () => helpContentsNote(getKnowledge().host),
  cards: { point_to_stripe: "stripe_payouts" },
  toolSchemas: () => buildToolSchemas(HOST_TOOLS as Record<string, ToolDefinition<HostToolContext>>),
  executeTool: (name, args, ctx) =>
    runTool(HOST_TOOLS as Record<string, ToolDefinition<HostToolContext>>, name, args, ctx),
};
