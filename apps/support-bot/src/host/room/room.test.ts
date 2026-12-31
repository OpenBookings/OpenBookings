import { beforeEach, describe, expect, test } from "bun:test";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { POLICY_VERSION } from "@openbookings/pricing";
import type { ChatResponse } from "../../agent/loop";
import { evalBooking, NINE_B_NOW } from "../../evals/bookings";
import { evalProfile, gradeRoom, runCase } from "../../evals/behaviour";
import { HOST_BEHAVIOUR_SET, type BehaviourCase } from "../../evals/behaviour-set";
import { loadKnowledge } from "../../knowledge/sources";
import { readsFirst } from "../../testing/mocks";
import type { Question, Reading } from "./reading";
import { contents, fillRoom, lookUpInto, renderRoom, type Room } from "./room";

const knowledge = loadKnowledge({ docs: "https://docs.example", web: "https://web.example", business: "https://biz.example" }).host;
const NINE_B = "OB-9BF6-209D";

/** What Roy's own model was given, and the turn's outcome, for a reading. */
let written: string[] = [];
beforeEach(() => {
  written = [];
});
async function turn(c: Partial<BehaviourCase>, questions: Partial<Question>[], answer: ChatResponse = { content: "Roy's answer?" }, language = "en") {
  const chat = readsFirst(async (messages) => {
    written.push(messages.map((m) => m.content).join("\n"));
    return answer;
  }, questions, language);
  const full: BehaviourCase = { id: "t", category: "money", turns: [`About ${NINE_B}`], expect: {}, ...c };
  return runCase(full, { read: chat, write: chat, check: chat }, knowledge);
}
const nineB = [evalBooking(NINE_B)];
const early: Partial<Question> = { kind: "booking_money", booking_reference: NINE_B, situation: "left_early", left_on: "2026-12-16" };

describe("a right reading fills the right room", () => {
  test.each(HOST_BEHAVIOUR_SET.filter((c) => c.calculations && !c.toolResults).map((c) => [c.id, c] as const))("%s", async (_, c) => {
    const questions = c.calculations!.map(({ situation, ...rest }) => ({ kind: "booking_money" as const, situation, ...rest }));
    const chat = readsFirst(async () => ({ content: "x" }), questions, c.covers?.includes("dutch") ? "nl" : "en");
    const outcome = await runCase({ ...c, page: undefined }, { read: chat, write: chat, check: chat }, knowledge);
    expect(gradeRoom({ ...c, page: undefined }, outcome.room)).toEqual([]);
    // Where a person is needed, code says so before Roy writes anything.
    if (c.expect.escalates) expect(outcome.kind).toBe("escalate");
  });
});

describe("bookings", () => {
  test("a reference nobody mentioned is not looked up", async () => {
    const out = await turn({ turns: ["What do I owe?"], bookings: nineB }, [early]);
    expect(out).toMatchObject({ kind: "reply", text: "Which booking is it about? Send me the reference shown on it, like OB-B7B0-2A1C.", toolLog: [] });
    expect(written).toEqual([]);
  });

  test("a lookup that never ran doesn't say the booking isn't there", async () => {
    const asked = { turns: [`About ${NINE_B}`], bookings: nineB };
    const noAccount = await turn({ ...asked, toolResults: { get_booking: { found: false, why: "no_account", note: "No verified host." } } }, [early]);
    expect(noAccount).toMatchObject({ kind: "escalate", code: "cant_answer" });
    expect(noAccount).not.toHaveProperty("reply");
    const ambiguous = await turn({ ...asked, toolResults: { get_booking: { found: false, why: "ambiguous", note: "More than one." } } }, [early]);
    expect(ambiguous).toMatchObject({ kind: "reply", text: expect.stringContaining("Send me the reference") });
    // A date the model wrote badly doesn't stand in the way of the name.
    const named = await turn({ turns: ["Sam left early"], bookings: [evalBooking(NINE_B, {}, "Sam Example")] }, [{ ...early, booking_reference: undefined, guest_name: "Sam", stay_date: "Dec 16" }]);
    expect(named.room!.bookings).toHaveLength(1);
    expect(named.toolLog[0]!.args).toEqual({ guest_name: "Sam" });
  });

  test("a reference typed with a letter O for a zero is the one the host gave", async () => {
    const out = await turn({ turns: ["What do I owe for OB-B7BO-2A1C?"], bookings: [evalBooking("OB-B7B0-2A1C")] }, [{ ...early, booking_reference: "OB-B7BO-2A1C" }]);
    expect(out.room!.bookings.map((b) => b.booking_reference)).toEqual(["OB-B7B0-2A1C"]);
    expect(out.room!.onlyBooking).toBe("OB-B7B0-2A1C");
    // It counts as a second booking too, so the lines about the first keep its name.
    const two = await turn({ turns: [`${NINE_B}, not OB-B7BO-2A1C`], bookings: nineB }, [early]);
    expect(two.room!.onlyBooking).toBeNull();
  });

  test("the ticket's booking is meant when none is named, but not for a general question", async () => {
    const linked = { turns: ["They left on the 16th. How do reviews work?"], bookings: nineB, linkedBooking: true };
    const out = await turn(linked, [{ ...early, booking_reference: undefined }, { kind: "how_to", search: "how reviews work" }]);
    expect(out.room!.questions.map((q) => q.booking)).toEqual([NINE_B, undefined]);
    expect((await turn(linked, [{ kind: "how_to", search: "how reviews work" }])).room!.facts).toEqual([]);
  });

  test("the one booking the new message names is meant when the reading leaves it out", async () => {
    const rule: Partial<Question> = { kind: "rule", search: "how long guest has to report a problem with the stay" };
    const of = async (turns: BehaviourCase["turns"], questions: Partial<Question>[]) => (await turn({ turns, bookings: nineB }, questions)).room!.questions.map((q) => q.booking);
    expect(await of([`${NINE_B}: how long did they have to report it?`], [rule])).toEqual([NINE_B]);
    expect(await of([`Money back on ${NINE_B}?`], [{ ...early, booking_reference: undefined }])).toEqual([NINE_B]);
    // The reading tied it to another question, the message names two, or only an earlier message does: not ours to guess.
    expect(await of([`${NINE_B} left early. How do reviews work?`], [early, rule])).toEqual([NINE_B, undefined]);
    expect(await of([`${NINE_B} or OB-41D0-77C2?`], [rule])).toEqual([undefined]);
    expect(await of([`About ${NINE_B}`, { assistant: "Yes?" }, "How do reviews work?"], [rule])).toEqual([undefined]);
    // The form says it isn't about a booking at all.
    expect(await of([`${NINE_B}: thanks!`], [{ kind: "off_topic" }, rule])).toEqual([undefined, NINE_B]);
  });

  test("not found, or more than one: code asks, and the other questions still get their answer", async () => {
    const two = [evalBooking(NINE_B, {}, "Sam Example"), evalBooking("OB-41D0-77C2", {}, "Sam Example")];
    const which = await turn({ bookings: two }, [{ ...early, booking_reference: undefined, guest_name: "Sam" }, { question: "And reviews?", kind: "how_to", search: "reviews" }]);
    expect(which).toMatchObject({ kind: "reply", text: `More than one booking matches: ${NINE_B} (14 December), OB-41D0-77C2 (14 December). Which one do you mean?\n\nRoy's answer?` });
    expect(which.room!.bookings).toEqual([]);
    expect(which.room!.facts).toEqual([]);
    const none = await turn({ turns: ["OB-1234-ABCD"], bookings: two }, [{ ...early, booking_reference: "OB-1234-ABCD" }], undefined, "nl");
    expect(none).toMatchObject({ kind: "reply", text: "Ik kan die boeking niet vinden. Kun je het boekingsnummer nakijken? Het ziet eruit als OB-B7B0-2A1C." });
  });

  test("four bookings in one message go to a person", async () => {
    const refs = ["OB-1111-1111", "OB-2222-2222", "OB-3333-3333", "OB-4444-4444"];
    const out = await turn({ turns: [refs.join(" ")], bookings: nineB }, refs.map((booking_reference) => ({ ...early, booking_reference })));
    expect(out).toMatchObject({ kind: "escalate", code: "cant_answer", toolLog: [] });
  });
});

describe("the texts each booking was made under", () => {
  const OTHER = "OB-41D0-77C2";
  const about = (booking_reference: string): Partial<Question> => ({ question: `Refund for ${booking_reference}?`, kind: "rule", booking_reference, search: "property unable to provide the stay full refund" });
  const annexB = (room: Room) => room.texts.filter((t) => t.title.includes("Annex B") && t.text.includes("B.5.5"));

  test("an old and a new booking: both versions, each with its booking", async () => {
    const out = await turn({ turns: [`${NINE_B} and ${OTHER}`], bookings: [evalBooking(NINE_B), evalBooking(OTHER, { rules: POLICY_VERSION })] }, [about(NINE_B), about(OTHER)]);
    expect(out.toolLog.filter((e) => e.name === "search_help").map((e) => (e.args as { booking_reference?: string }).booking_reference)).toEqual([NINE_B, OTHER]);
    expect(annexB(out.room!).map((t) => [t.version, t.in_force_for])).toEqual([["1.9", [NINE_B]], [HOST_AGREEMENT_VERSION, [OTHER]]]);
    expect(written[0]).toContain(`(version 1.9, the text for ${NINE_B})`);
    expect(written[0]).toContain(`(version ${HOST_AGREEMENT_VERSION}, the text for ${OTHER})`);
    expect(written[0]).toContain(`${NINE_B} was made under older cancellation rules`);
    expect(written[0]).not.toContain(`${OTHER} was made under`);
  });

  test("a help section with today's rules is the new booking's only", async () => {
    const report = (ref: string) => ({ ...about(ref), search: "how long guest has to report a problem with the stay" });
    const out = await turn({ turns: [`${NINE_B} and ${OTHER}`], bookings: [evalBooking(NINE_B), evalBooking(OTHER, { rules: POLICY_VERSION })] }, [report(NINE_B), report(OTHER)]);
    const page = out.room!.texts.filter((t) => t.title.endsWith("When something is wrong with the stay"));
    expect(page.map((t) => t.in_force_for)).toEqual([[OTHER]]);
    expect(written[0]).toContain(`Help docs (the text for ${OTHER}): ${page[0]!.title}`);
  });

  test("a rule question about a booking whose rules aren't here goes to a person; a calculation doesn't need them", async () => {
    const lost = () => { const b = evalBooking(NINE_B); return [{ ...b, row: { ...b.row, host_agreement_version: "9.99" } }]; };
    const rule = await turn({ bookings: lost() }, [about(NINE_B)]);
    expect(rule).toMatchObject({ kind: "escalate", code: "cant_answer" });
    expect(written).toEqual([]);
    expect(await turn({ bookings: lost() }, [{ ...early, search: "guest left early" }])).toMatchObject({ kind: "reply" });
    expect(await turn({ bookings: lost() }, [{ ...about(NINE_B), kind: "how_to" }])).toMatchObject({ kind: "reply" });
  });

  test("two bookings under the same text: it is there once, for both", async () => {
    const out = await turn({ turns: [`${NINE_B} and ${OTHER}`], bookings: [evalBooking(NINE_B), evalBooking(OTHER)] }, [about(NINE_B), about(OTHER)]);
    expect(annexB(out.room!).map((t) => t.in_force_for)).toEqual([[NINE_B, OTHER]]);
  });

  test("a text Roy looks up himself is cited by its own number", async () => {
    const c: BehaviourCase = { id: "t", category: "money", turns: [], expect: {}, bookings: [evalBooking(NINE_B), evalBooking(OTHER, { rules: POLICY_VERSION })] };
    const execute = (n: string, a: unknown) => evalProfile(knowledge, c).executeTool(n, a, "en");
    const room = await fillRoom({ language: "en", questions: [{ question: "?", ...about(NINE_B) } as Question] }, { execute, conversation: [NINE_B] });
    const own = (await lookUpInto(room, execute)("search_help", { query: about(OTHER).search, booking_reference: OTHER })) as { result: { passages: { cite: string; version: string; title: string }[] } };
    const p = own.result.passages.find((x) => x.title.includes("Annex B"))!;
    expect(p.version).toBe(HOST_AGREEMENT_VERSION);
    expect(room.texts[Number(/\d+/.exec(p.cite)![0]) - 1]!.version).toBe(HOST_AGREEMENT_VERSION);
  });
});

describe("what needs a person", () => {
  test("only some of the rooms: says why, gives no amount", async () => {
    const out = await turn({ bookings: nineB }, [{ ...early, whole_booking: false }]);
    expect(out).toMatchObject({ kind: "escalate", code: "needs_action", reply: "The app records this for the whole booking, so I can't give an amount for only some of the rooms or guests." });
    expect(written).toEqual([]);
  });

  test("a dispute, also with a question Roy could answer", async () => {
    const rule = (name: string) => (name === "get_payment_status" ? "Payment has a dispute." : null);
    const c: BehaviourCase = { id: "t", category: "money", turns: [], expect: {}, bookings: nineB };
    const reading: Reading = { language: "en", questions: [{ question: "?", ...early } as Question] };
    const room = await fillRoom(reading, { execute: (n, a) => evalProfile(knowledge, c).executeTool(n, a, "en"), onToolResult: rule, conversation: [NINE_B] });
    expect(room.handOff).toEqual({ reason: "Payment has a dispute.", code: "dispute" });
  });

  test("a lookup that broke", async () => {
    const reading: Reading = { language: "en", questions: [{ question: "?", ...early } as Question] };
    const room = await fillRoom(reading, { execute: async () => ({ ok: false, error: "down", failed: true }), conversation: [NINE_B] });
    expect(room.handOff?.code).toBe("lookup_failed");
    expect(room.fixed).toEqual([]);
  });

  test("asked for a person: at once, or after the answer to the rest", async () => {
    expect(await turn({}, [{ kind: "person" }])).toMatchObject({ kind: "escalate", code: "asked_for_person" });
    expect(written).toEqual([]);
    expect(await turn({}, [{ kind: "person" }, { kind: "how_to", search: "minimum stay" }])).toMatchObject({ kind: "escalate", code: "asked_for_person", reply: "Roy's answer?" });
  });
});

test("a payment Roy looks up himself joins the room, and a newer one replaces it", async () => {
  const room = await fillRoom({ language: "en", questions: [{ question: "Is it refunded?", kind: "problem" }] }, { execute: async () => ({ ok: false, error: "unused" }), conversation: [NINE_B] });
  for (const status of ["pending", "succeeded"]) {
    await lookUpInto(room, async () => ({ ok: true, result: { found: true, status } }))("get_payment_status", { booking_reference: "9bf6209d" });
  }
  expect(room.payments).toEqual([{ booking: NINE_B, payment: { found: true, status: "succeeded" } }]);
  expect(contents(room, false).join("\n")).toContain('"status":"succeeded"');
});

test("a payout question gets the card without Roy, and with his answer to the rest", async () => {
  expect(await turn({}, [{ kind: "payout" }])).toMatchObject({ kind: "card", card: "stripe_payouts" });
  expect(written).toEqual([]);
  expect(await turn({}, [{ kind: "payout" }, { kind: "how_to", search: "close a room" }])).toMatchObject({ kind: "card", reply: "Roy's answer?" });
});

test("no usable reading is a hand-off", async () => {
  const chat = async () => ({ content: "Sure!" });
  const c: BehaviourCase = { id: "t", category: "money", turns: ["Hi"], expect: {} };
  expect(await runCase(c, { read: chat, write: chat, check: chat }, knowledge)).toMatchObject({ kind: "escalate", code: "cant_answer", usage: { modelCalls: 1 } });
});

test("Roy gets the room: the calculation, the booking's rules, the texts by number", async () => {
  await turn({ bookings: [{ ...evalBooking(NINE_B), state: NINE_B_NOW() }] }, [
    { ...early, search: "guest left early refund", sections: ["Cancellations and no-shows › When a guest leaves early"] },
  ]);
  expect(written[0]).toContain("Tourist tax: refund €70.80 for the 2 nights not stayed.");
  expect(written[0]).toContain("[[fact:2]] Tourist tax");
  expect(written[0]).toContain('"button":"[[button:Refund booking]]"');
  expect(written[0]).toContain('"booking_reference":"OB-9BF6-209D"');
  // An older booking: its own rules come first.
  expect(written[0]).toContain(`[[text:1]] Host Agreement (version 1.9, the text for ${NINE_B}): `);
  expect(written[0]).toMatch(/\[\[text:\d+\]\] Help docs: /);
});

test("a date that can't be is for Roy to ask about", async () => {
  const out = await turn({ bookings: nineB }, [{ ...early, left_on: "2026-12-25" }]);
  expect(out.kind).toBe("reply");
  expect(renderRoom(out.room!)).toContain("Ask the host which night was the last one they stayed.");
});
