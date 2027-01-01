import { z } from "zod";
import { bookingReference } from "@openbookings/db/booking-reference";
import {
  findReservationByReference,
  findReservationsByGuestEmail,
  type SupportReservation,
} from "@openbookings/db";
import { getPaymentSummary } from "@openbookings/stripe";
import { reportError } from "../observability";
import { trace } from "../trace";
import { getKnowledge, searchHelp, searchHelpForBooking } from "../knowledge";
import { policyView } from "../policy-view";
import { euros, paymentView } from "../amounts";

/**
 * Tool registry for the guest agent: one Zod schema per tool's arguments,
 * validated before the handler runs. `escalate_to_human` has no handler here —
 * the loop treats it as a terminal signal.
 *
 * Authorization model: **no tool takes the guest's identity as an argument.**
 * Whose data a lookup may touch comes from `ToolContext`, which is derived
 * server-side from the Chatwoot contact on the conversation. Arguments are
 * model-controlled, and the model relays whatever the guest typed — so an
 * email or a payment id in the argument list is attacker-controlled input, not
 * proof of ownership. Every handler resolves a record, then checks it belongs
 * to the context guest before returning any of it.
 */

/** Server-derived identity of the guest in this conversation. Never model-supplied. */
export type ToolContext = {
  /** Chatwoot contact email, lowercased; null when the contact has none on file. */
  guestEmail: string | null;
  /**
   * Whether that email was verified by Chatwoot identity validation (see
   * chatwoot/identity.ts). Required, not optional, so a call site that forgets
   * it fails to compile instead of defaulting to trusted. When false the email
   * is only a claim: it can confirm that a booking the guest names by reference
   * is theirs, but it must never be used to enumerate bookings.
   */
  guestEmailVerified: boolean;
};

/**
 * Returned both when nothing matches and when the match belongs to another
 * guest. The two cases must be indistinguishable, otherwise the tool becomes
 * an oracle for "does this booking reference exist".
 */
const NO_MATCHING_BOOKING = {
  found: false,
  note: "No booking with that reference on this guest's account. Ask them to re-check the reference in their confirmation email.",
} as const;

/**
 * Fail closed: an anonymous contact (web widget with no email captured) gets
 * no booking data at all. A human agent can verify identity out of band.
 */
const NO_VERIFIED_GUEST = {
  found: false,
  note: "This conversation has no verified guest account attached, so booking data cannot be looked up. Call escalate_to_human so an agent can verify the guest's identity.",
} as const;

/**
 * Listing by email alone is refused when the email is unverified: anyone can
 * type another guest's address into a chat box. The full booking UUID is
 * known only to the booker (their booking link), so naming it is the second
 * factor. The short OB-XXXX-XXXX reference is not enough for that (see
 * findOwnedReservation).
 */
const NEEDS_BOOKING_REFERENCE = {
  found: false,
  note: "This conversation's email address is not verified, so bookings cannot be listed from it. Until it is, a booking can only be looked up by its full booking ID (a UUID, from the guest's booking link), not the short OB- booking reference; otherwise call escalate_to_human so an agent can verify them.",
} as const;

/**
 * Ownership test. Both sides are normalised here rather than relying on the
 * caller having done it — a missed normalisation upstream would silently turn
 * into a failed match, or worse, a passing one.
 * Bookings with no guest email on record match nobody.
 */
function guestOwns(r: SupportReservation, guestEmail: string): boolean {
  const owner = r.guest_email?.trim().toLowerCase() ?? "";
  const guest = guestEmail.trim().toLowerCase();
  return owner.length > 0 && guest.length > 0 && owner === guest;
}

/** The context email, or null when it is absent or blank. */
function identifiedGuest(ctx: ToolContext): string | null {
  const email = ctx.guestEmail?.trim().toLowerCase();
  return email ? email : null;
}

const FULL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a reference to a booking the context guest actually owns, or null.
 * The single choke point every reference-taking tool goes through.
 */
async function findOwnedReservation(
  bookingReference: string,
  guestEmail: string,
  ctx: ToolContext,
): Promise<SupportReservation | null> {
  // With an unverified email the reference is the second factor, so only the
  // full booking UUID counts: the short OB-XXXX-XXXX is printed on emails,
  // invoices and at the hotel, and is far easier to come by or guess.
  if (!ctx.guestEmailVerified && !FULL_UUID_RE.test(bookingReference.trim())) {
    trace("tools", "refused a short reference on an unverified email");
    return null;
  }
  const r = await findReservationByReference(bookingReference);
  if (!r) return null;
  if (!guestOwns(r, guestEmail)) {
    trace("tools", "ownership check failed: reference belongs to another guest", {
      booking_reference: bookingReference,
    });
    return null;
  }
  return r;
}

function reservationView(r: SupportReservation) {
  return {
    booking_reference: bookingReference(r.booking_id),
    status: r.status,
    check_in_date: r.check_in_date,
    check_out_date: r.check_out_date,
    check_in_time: r.check_in_time,
    check_out_time: r.check_out_time,
    total: euros(r.total_cents),
    rooms_total: euros(r.rooms_total_cents),
    tourist_tax: euros(r.tourist_tax_cents),
    currency: r.currency,
    property: { name: r.property_name, city: r.property_city, country: r.property_country },
    cancelled_at: r.cancelled_at,
    cancellation_reason: r.cancellation_reason,
    rooms: r.rooms.map((room) => ({
      room: room.room_name,
      rate_plan: room.rate_plan_name,
      adults: room.adults,
      children: room.children,
      nights: room.total_nights,
      stay_total: euros(room.stay_total_cents),
      pay_at_property: euros(room.pay_at_property_cents),
      cancellation: policyView(room, r.timezone, r.confirmed_at, new Date()),
    })),
  };
}

// No guest_email field by design: the account is fixed by ToolContext. Omitting
// booking_reference means "this guest's recent bookings", which is why the
// schema has no required fields and no "at least one of" refinement.
const getReservationArgs = z.object({
  booking_reference: z
    .string()
    .describe(
      "The booking reference from the guest's confirmation, e.g. OB-B7B0-2A1C. Omit to list the guest's recent bookings.",
    )
    .optional(),
});

// No payment_intent_id field by design: a pi_ id carries no ownership link, so
// accepting one lets a guest read any payment on the platform. Payments are
// reachable only through a booking reference, which is ownership-checked.
const getPaymentStatusArgs = z.object({
  booking_reference: z.string().describe("Booking reference to look the payment up from."),
});

const getCancellationPolicyArgs = z.object({
  booking_reference: z.string().describe("The booking reference, e.g. OB-B7B0-2A1C."),
});

/** Shared by the guest and host registries: one question, in the sources' language. */
/** search_help with a booking that can't be looked up: the general rules can still be read. */
export const withoutBooking = <T extends { note: string }>(refusal: T) => ({
  ...refusal,
  note: `${refusal.note} For the general rules, search again without booking_reference.`,
});

export const searchHelpArgs = z.object({
  query: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .describe("The question in a few English words, as the help text would phrase it, e.g. \"cancel booking refund\"."),
  booking_reference: z
    .string()
    .optional()
    .describe("Pass it when the question is about one booking: you then get the texts in force when it was made."),
});

/**
 * What the assistant can already answer, posted as his message before a
 * signal tool's fixed step (a hand-off, a card). It goes through the same
 * amount check as any reply (process.ts).
 */
const partialReply = z
  .string()
  .optional()
  .describe(
    "Optional. The part of the message you can answer yourself, from your tools and the help docs, written as your reply: it is posted as your message first. Same rules as any reply. Leave it out when you have nothing useful to add.",
  );

const escalateArgs = z.object({
  reply: partialReply,
  reason: z
    .string()
    .describe("Short summary for the human agent: what the guest needs and why the bot is handing off."),
  why: z
    .enum(["asked_for_person", "needs_action", "dispute", "cant_answer"])
    .optional()
    .describe(
      "Which case this is: asked_for_person (they asked for a human), needs_action (they need something changed or refunded that they can't do themselves), dispute (a dispute or chargeback), cant_answer (anything else: your tools or the help text don't have the answer).",
    ),
});

/** Arguments of a card tool (the host's point_to_stripe). */
export const cardArgs = z.object({ reply: partialReply });

export type ToolDefinition<Ctx = ToolContext> = {
  description: string;
  schema: z.ZodType;
  /** Absent for signal tools (escalate_to_human) — the loop intercepts those. */
  execute?: (args: never, ctx: Ctx) => Promise<unknown>;
};

export const TOOLS = {
  get_reservation: {
    description:
      "Look up the reservation(s) of the guest you are talking to. Provide booking_reference when the guest gives one (most precise); omit it to list their recent bookings. Lookups are automatically scoped to this guest's account — you cannot and need not specify whose bookings to fetch. Returns booking status, dates, property, amounts, and the cancellation policy tier per room.",
    schema: getReservationArgs,
    execute: async (args: z.infer<typeof getReservationArgs>, ctx: ToolContext) => {
      const guestEmail = identifiedGuest(ctx);
      if (!guestEmail) return NO_VERIFIED_GUEST;
      if (args.booking_reference) {
        const r = await findOwnedReservation(args.booking_reference, guestEmail, ctx);
        return r ? reservationView(r) : NO_MATCHING_BOOKING;
      }
      if (!ctx.guestEmailVerified) {
        trace("tools", "refused to list bookings by unverified email");
        return NEEDS_BOOKING_REFERENCE;
      }
      const rows = await findReservationsByGuestEmail(guestEmail);
      return rows.length > 0
        ? { found: true, bookings: rows.map(reservationView) }
        : { found: false, note: "No bookings on this guest's account." };
    },
  },
  get_payment_status: {
    description:
      "Look up the payment for one of this guest's bookings: payment status, amount, and refunds (if any). Identify the booking by booking_reference; the payment is resolved from it.",
    schema: getPaymentStatusArgs,
    execute: async (args: z.infer<typeof getPaymentStatusArgs>, ctx: ToolContext) => {
      const guestEmail = identifiedGuest(ctx);
      if (!guestEmail) return NO_VERIFIED_GUEST;
      const r = await findOwnedReservation(args.booking_reference, guestEmail, ctx);
      if (!r) return NO_MATCHING_BOOKING;
      if (!r.stripe_payment_intent_id || !r.stripe_account_id) {
        return { found: false, note: "This booking has no payment on record yet." };
      }
      const summary = await getPaymentSummary(r.stripe_payment_intent_id, r.stripe_account_id);
      if (!summary) return { found: false, note: "No payment found for that booking." };
      return new ResultWithFacts(paymentView(summary), summary);
    },
  },
  get_cancellation_policy: {
    description:
      "Get the cancellation policy that applies to one of this guest's bookings, per room: the tier (Flex / Standard / Non-refundable), its rule, the exact deadlines for that booking in the property's local time, and what a no-show, leaving early and the tourist tax mean for it, under the rules the booking was made with.",
    schema: getCancellationPolicyArgs,
    execute: async (args: z.infer<typeof getCancellationPolicyArgs>, ctx: ToolContext) => {
      const guestEmail = identifiedGuest(ctx);
      if (!guestEmail) return NO_VERIFIED_GUEST;
      const r = await findOwnedReservation(args.booking_reference, guestEmail, ctx);
      if (!r) return NO_MATCHING_BOOKING;
      return {
        booking_reference: bookingReference(r.booking_id),
        check_in_date: r.check_in_date,
        check_out_date: r.check_out_date,
        status: r.status,
        policies: r.rooms.map((room) => ({
          room: room.room_name,
          rate_plan: room.rate_plan_name,
          ...policyView(room, r.timezone, r.confirmed_at, new Date()),
        })),
      };
    },
  },
  search_help: {
    description:
      "Search OpenBookings' Terms of Service and Privacy Policy: how booking through OpenBookings works, who the contract is with, payment, cancellations and refunds in general, problems with a stay, reviews, accounts, and what personal data is kept and for how long. Call it for any question about how OpenBookings works or its rules, before answering. For this guest's own booking, use the booking tools first, and pass its reference here when you also need the rules' text. Write the query in English.",
    schema: searchHelpArgs,
    execute: async (args: z.infer<typeof searchHelpArgs>, ctx: ToolContext) => {
      if (!args.booking_reference) return searchHelp(getKnowledge().guest, args.query);
      const guestEmail = identifiedGuest(ctx);
      if (!guestEmail) return NO_VERIFIED_GUEST;
      const r = await findOwnedReservation(args.booking_reference, guestEmail, ctx);
      return r ? searchHelpForBooking("guest", r, args.query) : withoutBooking(NO_MATCHING_BOOKING);
    },
  },
  escalate_to_human: {
    description:
      "Hand the conversation to a human support agent. Call this when the guest asks for a person, when the request involves a dispute/chargeback or an action you cannot perform (refunds, changes), or when you cannot resolve the question with your tools. Pass a short reason summarizing what the guest needs.",
    schema: escalateArgs,
    // Signal tool: no execute — the loop treats a call to it as terminal.
  },
} satisfies Record<string, ToolDefinition>;

/** Tool declarations (name, description, JSON schema of the arguments), for any registry. */
export function buildToolSchemas<Ctx>(registry: Record<string, ToolDefinition<Ctx>>) {
  return Object.entries(registry).map(([name, def]) => ({
    type: "function" as const,
    function: {
      name,
      description: def.description,
      // Refinements (the "at least one of" checks) don't serialize to JSON
      // schema; the runtime schema in runTool still enforces them.
      parameters: z.toJSONSchema(def.schema, { io: "input", target: "draft-7" }) as Record<
        string,
        unknown
      >,
    },
  }));
}

/** The guest registry's declarations. */
export function guestToolSchemas() {
  return buildToolSchemas(TOOLS as Record<string, ToolDefinition>);
}

/**
 * A result with two readers: the model reads `forModel`, the rule checks in
 * process.ts (`onToolResult`) read `facts`. The payment lookups use it so the
 * model sees euros (amounts.ts) while the dispute and refund rule keeps
 * reading the payment in cents.
 */
export class ResultWithFacts {
  constructor(
    readonly forModel: unknown,
    readonly facts: unknown,
  ) {}
}

export type ToolExecutionResult =
  /** `facts`: what the rule checks read instead of `result`, when the tool gave them. */
  | { ok: true; result: unknown; facts?: unknown }
  /** `failed`: the tool itself broke (not the model's call to it). */
  | { ok: false; error: string; failed?: true };

/**
 * Validate and run a tool call coming back from the model against a registry.
 * Unknown tools and invalid arguments become error results fed back to the
 * model — never throws for model-controlled input. `escalate_to_human` must be
 * intercepted by the loop before this is called.
 *
 * `ctx` is required, not optional: a default would silently re-open the
 * unauthorized-lookup hole at any call site that forgot to pass it.
 */
export async function runTool<Ctx>(
  registry: Record<string, ToolDefinition<Ctx>>,
  name: string,
  rawArgs: unknown,
  ctx: Ctx,
): Promise<ToolExecutionResult> {
  const def = Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (!def || !def.execute) {
    return { ok: false, error: `Unknown tool: ${name}` };
  }
  const parsed = def.schema.safeParse(rawArgs);
  if (!parsed.success) {
    const error = `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`;
    trace("tools", `${name} rejected: invalid args`, { error });
    return { ok: false, error };
  }
  try {
    const out = await def.execute(parsed.data as never, ctx);
    return out instanceof ResultWithFacts
      ? { ok: true, result: out.forModel, facts: out.facts }
      : { ok: true, result: out };
  } catch (err) {
    console.error("Tool %s failed", name, err);
    // The turn carries on (the model is told, and may hand off): reported so
    // a broken lookup is seen. The turn's span tags it with the conversation.
    reportError(err, { area: "tool", tool: name });
    trace("tools", `${name} threw`, { err: String(err) });
    return {
      ok: false,
      error: `Tool ${name} failed to execute. Do not retry more than once; escalate if this blocks you.`,
      failed: true,
    };
  }
}

/** Run a guest tool. */
export async function executeTool(
  name: string,
  rawArgs: unknown,
  ctx: ToolContext,
): Promise<ToolExecutionResult> {
  return runTool(TOOLS as Record<string, ToolDefinition>, name, rawArgs, ctx);
}

export { escalateArgs };
