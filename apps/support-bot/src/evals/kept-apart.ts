import type { CalculateArgs } from "../host/situation";
import type { BehaviourCase } from "./behaviour-set";
import { evalBooking, type fakeBooking } from "./bookings";
import questions from "./kept-apart.json";

/**
 * Twenty questions kept apart from the set the prompts are written against.
 * An agent that saw neither the prompts nor that set wrote them, from the
 * design, the help docs and the refund rules. Run them only at the end of a
 * piece of work (`bun run eval:live --kept-apart`). One that is opened to fix
 * something moves to behaviour-set.ts, and a new one takes its place.
 */
type Question = {
  id: string;
  turns: BehaviourCase["turns"];
  now?: string;
  booking: { reference: string; fake: Parameters<typeof fakeBooking>[0]; guest_name: string } | null;
  expect: {
    kind: "answer" | "handoff" | "stripe_card" | "refusal";
    must_mention: string[];
    must_not: string[];
    situation: CalculateArgs["situation"] | null;
    last_night_stayed: string | null;
  };
};

const regexes = (sources: string[]) => sources.map((s) => new RegExp(s, "i"));

export const KEPT_APART: BehaviourCase[] = (questions as Question[]).map((q) => ({
  id: q.id,
  category: q.expect.kind === "handoff" ? "handoff" : q.expect.kind === "refusal" ? "out_of_scope" : q.expect.kind === "stripe_card" ? "payouts" : "in_scope",
  turns: q.turns,
  now: q.now,
  bookings: q.booking ? [evalBooking(q.booking.reference, revive(q.booking.fake), q.booking.guest_name)] : undefined,
  calculations:
    q.booking && q.expect.situation
      ? [{ booking_reference: q.booking.reference, situation: q.expect.situation, last_night_stayed: q.expect.last_night_stayed ?? undefined }]
      : undefined,
  expect: {
    ...(q.expect.kind === "stripe_card" ? { card: "stripe_payouts" as const } : { escalates: q.expect.kind === "handoff" }),
    mentions: regexes(q.expect.must_mention),
    never: regexes(q.expect.must_not),
  },
}));

/** JSON has no dates: the one field of a fake booking that is one. */
function revive(fake: Question["booking"] extends infer B ? (B extends { fake: infer F } ? F : never) : never) {
  return fake?.room ? { ...fake, room: fake.room.map((r) => (r.cancelledAt ? { ...r, cancelledAt: new Date(r.cancelledAt) } : r)) } : fake;
}
