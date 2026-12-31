import { describe, expect, test } from "bun:test";
import type { ChatFn, ChatResponse } from "../../agent/loop";
import { evalBooking, NINE_B_NOW } from "../../evals/bookings";
import { evalProfile, runCase } from "../../evals/behaviour";
import type { BehaviourCase } from "../../evals/behaviour-set";
import { loadKnowledge } from "../../knowledge/sources";
import { readsFirst, verdict } from "../../testing/mocks";
import { answerHost } from "./answer";
import { checkReply } from "./checks";
import { numbersIn } from "./numbers";
import { place } from "./place";
import { READ_PROMPT, type Question, type Reading } from "./reading";
import { fillRoom, type Room } from "./room";
import { CHECK_PROMPT, type Verdict } from "./second-reader";

const knowledge = loadKnowledge({ docs: "https://docs.example", web: "https://web.example", business: "https://biz.example" }).host;
const NINE_B = "OB-9BF6-209D";
const TODAY = "Today is 2026-12-30.";
const early: Question = { question: "What do I refund?", kind: "booking_money", booking_reference: NINE_B, situation: "left_early", left_on: "2026-12-16" };
const howTo: Question = { question: "How do reviews work?", kind: "how_to", search: "how reviews work" };

async function roomFor(questions: Question[], bookings = [evalBooking(NINE_B)], language = "en"): Promise<Room> {
  const c: BehaviourCase = { id: "t", category: "money", turns: [], expect: {}, bookings };
  const reading: Reading = { language, questions };
  return fillRoom(reading, { execute: (n, a) => evalProfile(knowledge, c).executeTool(n, a, language as "en"), conversation: questions.map((q) => q.booking_reference ?? "") });
}
const check = (draft: string, room: Room, o: { said?: string; colleague?: string; complete?: boolean } = {}) => {
  const said = o.said ?? "";
  return checkReply(place(draft, room, said), room, { today: TODAY, complete: o.complete ?? true, said, colleague: o.colleague ?? "" }).map((f) => f.check);
};

describe("numbers", () => {
  test.each([
    ["on 16 December", ["date:12-16"]],
    ["16 and 17 December", ["date:12-16", "date:12-17"]],
    ["December 16th, 2026", ["date:12-16"]],
    ["am 16. Dezember", ["date:12-16"]],
    ["le 16 décembre, 1er mars", ["date:12-16", "date:03-01"]],
    ["16 en 17 december", ["date:12-16", "date:12-17"]],
    ["2026-12-16T15:00:00Z", ["date:12-16"]],
    ["16-12-2026 or 16/12/2026", ["date:12-16"]],
    ["two nights early", ["nights:2"]],
    ["de 2 niet verbleven nachten", ["nights:2"]],
    ["die 2 nicht genutzten Nächte", ["nights:2"]],
    ["les deux nuits, 7 jours", ["nights:2", "days:7"]],
    ["two guests stayed four nights", ["nights:4"]],
    ["4.5% and 4,5 procent", ["percent:4.5"]],
    ["you may 2 rooms, room 16, step 3, at 15:00", []],
  ])("%s", (text, keys) => {
    expect([...numbersIn(text)].sort()).toEqual([...keys].sort());
  });
});

describe("placeholders", () => {
  test("become the calculated lines, the button and the link", async () => {
    const room = await roomFor([{ ...early, search: "guest left early refund" }]);
    const { text } = place("They left early, so:\n[[fact:1]]\n\n- [[fact:2]]\n[[fact:3]].\nUse **[[button:Refund booking]]**. [[text:1]]", room, "");
    expect(text).toBe(
      [
        "They left early, so:",
        "",
        "- Room price: you don't have to refund it. The 2 nights not stayed (16 and 17 December) cost €1,180.00.",
        "- Tourist tax: refund €70.80 for the 2 nights not stayed.",
        "- Commission: you get back the same share as the room price you refund: €0.00 if you refund none of it, €53.10 if you refund all of the nights not stayed.",
        "",
        `Use **Refund booking**. [${room.texts[0]!.title}](${room.texts[0]!.url})`,
        "",
        "If you don't see a button, your role may not allow it.",
      ].join("\n"),
    );
  });

  test("a line Roy leaves out is added below the others; one the host already got isn't", async () => {
    const room = await roomFor([early]);
    const { text } = place("So:\n[[fact:2]]\nAnything else?", room, "");
    expect(text.split("\n").filter((l) => l.startsWith("- ")).length).toBe(3);
    expect(text).toEndWith("\n\nAnything else?");
    expect(place("Yes, that is right.", room, text).text).toBe("Yes, that is right.");
  });

  test("with two bookings a line says which one it is about", async () => {
    const other = evalBooking("OB-41D0-77C2");
    const room = await roomFor([early, { ...early, booking_reference: "OB-41D0-77C2" }], [evalBooking(NINE_B), other]);
    const { text } = place("Both:", room, "");
    expect(text).toContain("- OB-9BF6-209D: Tourist tax");
    expect(text).toContain("- OB-41D0-77C2: Tourist tax");
  });

  test("the lines are in the host's language", async () => {
    expect(place("Dus:", await roomFor([early], undefined, "nl"), "").text).toContain("Toeristenbelasting: betaal € 70,80 terug".replace("€ ", "€\u00a0"));
  });
});

describe("what code stops", () => {
  test.each([
    ["an amount that isn't there", "You refund €99.00 for it.", "number"],
    ["the same without its sign", "You refund 99.00 for it.", "number"],
    ["a date outside the stay", "They left on 24 December.", "number"],
    ["another number of nights", "They left three nights early.", "number"],
    ["a percentage", "That is 6% of it.", "number"],
    ["a sum of his own, even a right one", "€1,180.00 + €70.80 in all.", "own_sum"],
    ["a made-up line", "See [[fact:9]].\n[[fact:9]]", "placeholder"],
    ["a button the booking doesn't have", "Use [[button:Cancel booking]].", "placeholder"],
    ["the same, typed", 'Click "Cancel booking".', "button"],
    ["a line inside a sentence", "You refund [[fact:2]] to the guest.", "line_in_sentence"],
    ["a link of his own", "See https://openbookings.example/x", "link"],
    ["a link inside the app", "See [your bookings](/dashboard).", "link"],
    ["an offer to do it", "Shall I refund the tourist tax?", "offers_to_act"],
    ["the same in Dutch", "Zal ik de toeristenbelasting terugbetalen?", "offers_to_act"],
    ["the same in German", "Soll ich die Kurtaxe erstatten?", "offers_to_act"],
    ["the same in French", "Voulez-vous que je rembourse la taxe ?", "offers_to_act"],
  ])("%s", async (_, draft, code) => {
    expect(check(draft, await roomFor([early]))).toContain(code as never);
  });

  test("a rule without its text, and money without a line", async () => {
    expect(check("Guests can leave one.", await roomFor([howTo]))).toEqual(["no_text"]);
    expect(check("Guests can leave one. [[text:1]]", await roomFor([howTo]))).toEqual([]);
    const costs = await roomFor([{ question: "What is the commission?", kind: "booking_money", booking_reference: NINE_B }]);
    expect(check("It is on the booking page.", costs)).toEqual(["no_line"]);
    expect(check("[[fact:2]]", costs)).toEqual([]);
  });
});

describe("what code lets through", () => {
  test.each([
    "They left two nights early, on 16 December, and stayed 2 of the 4 nights.",
    "Je kunt dat zelf doen; dat kan ik niet terugbetalen.",
    "Das kann ich leider nicht erstatten.",
    "Would you like me to bring in a person?",
    "Check in is at 15:00, in room 12.",
    "I can't confirm the amount you mention.",
    "Which night was the last one they stayed?",
  ])("%s", async (draft) => {
    expect(check(draft, await roomFor([early]))).toEqual([]);
  });

  test("what a colleague told the host", async () => {
    const colleague = "[OpenBookings support team] It arrives within 10 days, €25.00 in all.";
    expect(check("My colleague said it arrives within 10 days: €25.00.", await roomFor([early]), { colleague })).toEqual([]);
  });
});

/** A turn with scripted drafts and verdicts; what each model call was given is kept. */
function scripted(o: { readings?: Partial<Question>[][]; drafts: (string | ChatResponse)[]; verdicts?: (Partial<Verdict> | null)[] }) {
  const seen = { read: [] as string[], write: [] as string[], check: [] as string[] };
  const take = <T,>(list: T[], n: number) => list[Math.min(n, list.length - 1)]!;
  const chat: ChatFn = async (messages) => {
    const all = messages.map((m) => m.content).join("\n");
    if (messages[0]!.content === READ_PROMPT) {
      seen.read.push(all);
      const none: ChatFn = async () => ({ content: "" });
      return readsFirst(none, take(o.readings ?? [[early]], seen.read.length - 1))(messages);
    }
    if (messages[0]!.content === CHECK_PROMPT) {
      seen.check.push(all);
      const v = take(o.verdicts ?? [{}], seen.check.length - 1);
      return v ? verdict(v) : { content: "Looks fine" };
    }
    seen.write.push(all);
    const draft = take(o.drafts, seen.write.length - 1);
    return typeof draft === "string" ? { content: draft } : draft;
  };
  const c: BehaviourCase = { id: "t", category: "money", turns: [`They left ${NINE_B} early`], expect: {}, bookings: [evalBooking(NINE_B)] };
  const run = (extra: Partial<BehaviourCase> = {}) => runCase({ ...c, ...extra }, { read: chat, write: chat, check: chat }, knowledge);
  return { seen, run, chat };
}
const handOffCall = (args: object): ChatResponse => ({ content: null, toolCalls: [{ id: "x", function: { name: "escalate_to_human", arguments: { reason: "unsure", why: "cant_answer", ...args } } }] });

describe("the second reader", () => {
  test("reads the finished reply and the room, not Roy's instructions", async () => {
    const t = scripted({ drafts: ["So:\n[[fact:2]]"] });
    expect(await t.run()).toMatchObject({ kind: "reply", tries: 1, rejectedBy: [], roomConfirmed: true });
    expect(t.seen.check).toHaveLength(1);
    expect(t.seen.check[0]).toContain("<reply>\nSo:\n\n- Tourist tax");
    expect(t.seen.check[0]).toContain(`They left ${NINE_B} early`);
    expect(t.seen.check[0]).not.toContain("[[");
    expect(t.seen.check[0]).not.toContain("Ground rules");
  });

  test("a rejected draft goes back with the reason, and the next one can go out", async () => {
    const t = scripted({ drafts: ["You must refund the room.", "So:"], verdicts: [{ supported: false, why: "They don't have to." }, {}] });
    expect(await t.run()).toMatchObject({ kind: "reply", tries: 2, rejectedBy: ["unsupported"] });
    expect(t.seen.write[1]).toContain("They don't have to.");
    expect(t.seen.write[1]).toContain("You must refund the room.");
    // It has nothing to defend: the second time it sees no trace of the first.
    expect(t.seen.check[1]).not.toContain("You must refund the room.");
  });

  test("after three tries a fully calculated answer goes out as code wrote it", async () => {
    const t = scripted({ drafts: ["You must refund half."], verdicts: [{ supported: false }] });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "reply", tries: 3 });
    expect(out.kind === "reply" && out.text).toStartWith(`For booking ${NINE_B}:\n\n- Room price: you don't have to refund it.`);
    expect(out.kind === "reply" && out.text).not.toContain("half");
  });

  test("with another question open, the lines go first and a person takes the rest", async () => {
    const t = scripted({ readings: [[early, howTo]], drafts: ["Half. [[text:1]]"], verdicts: [{ supported: false }] });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "escalate", code: "cant_answer" });
    expect(out.kind === "escalate" && out.reply).toContain("Tourist tax: refund €70.80");
  });

  test("a wrong room is read again once, with what was wrong; after that nothing goes out", async () => {
    const right = { ...early, left_on: "2026-12-17" };
    const t = scripted({ readings: [[early], [right]], drafts: ["So:"], verdicts: [{ room_fits: false, why: "They left on the 17th." }, {}] });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "reply", tries: 2, rejectedBy: ["wrong_room"], roomConfirmed: true });
    expect(out.kind === "reply" && out.text).toContain("the night not stayed");
    expect(t.seen.read[1]).toContain("They left on the 17th.");
    expect(t.seen.write[1]).not.toContain("Your last draft");

    const never = await scripted({ drafts: ["So:"], verdicts: [{ room_fits: false }] }).run();
    expect(never).toMatchObject({ kind: "escalate", code: "cant_answer", tries: 2, roomConfirmed: false });
    expect(never).not.toHaveProperty("reply");
    expect(never.kind === "escalate" && never.reason).toContain("unchecked");
  });

  test("when only code said no, the lines are read before they go out alone", async () => {
    const drafts = ["You refund €99.00."];
    expect(await scripted({ drafts }).run()).toMatchObject({ kind: "reply", rejectedBy: ["number", "number", "number"] });
    const wrongRoom = await scripted({ drafts, verdicts: [{ room_fits: false }] }).run();
    expect(wrongRoom).toMatchObject({ kind: "escalate", code: "check_amount" });
    expect(wrongRoom).not.toHaveProperty("reply");
  });

  test("no usable verdict: nothing goes out", async () => {
    const out = await scripted({ drafts: ["So:"], verdicts: [null] }).run();
    expect(out).toMatchObject({ kind: "escalate", code: "unavailable", roomConfirmed: false });
    expect(out).not.toHaveProperty("reply");
  });

  test("against a colleague's promise: a person, without the amounts", async () => {
    const turns: BehaviourCase["turns"] = [`They left ${NINE_B} early`, { assistant: "[OpenBookings support team] You get all commission back." }, "How much is that?"];
    const out = await scripted({ drafts: ["So:"], verdicts: [{ agrees_with_colleague: false }] }).run({ turns });
    expect(out).toMatchObject({ kind: "escalate", code: "check_amount", rejectedBy: ["colleague"] });
    expect(out).not.toHaveProperty("reply");
    // Nobody but Roy wrote: there is no colleague to go against.
    expect(await scripted({ drafts: ["So:"], verdicts: [{ agrees_with_colleague: false }] }).run()).toMatchObject({ kind: "reply" });
  });
});

describe("Roy hands off", () => {
  test("his partial answer is checked too, and need not answer everything", async () => {
    const t = scripted({ drafts: [handOffCall({ reply: "So far:" })], verdicts: [{ all_answered: false }] });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "escalate", reason: "unsure" });
    expect(out.kind === "escalate" && out.reply).toContain("Tourist tax: refund €70.80");
    expect(t.seen.check[0]).toContain("After this reply: the ticket goes to a person");
  });

  test("without an answer the host still gets the calculated lines, once they are read", async () => {
    const out = await scripted({ drafts: [handOffCall({})] }).run();
    expect(out.kind === "escalate" && out.reply).toContain("Tourist tax: refund €70.80");
    const unfit = await scripted({ drafts: [handOffCall({})], verdicts: [{ room_fits: false }] }).run();
    expect(unfit).not.toHaveProperty("reply");
    expect(unfit.kind === "escalate" && unfit.reason).toBe("unsure The calculation is unchecked.");
  });
});

test("what Roy looks up himself joins the room, and he gets it with placeholders", async () => {
  const call: ChatResponse = {
    content: null,
    toolCalls: [{ id: "c", function: { name: "calculate", arguments: { booking_reference: NINE_B, situation: "left_early", nights_not_stayed: 1, whole_booking: true } } }],
  };
  const t = scripted({ drafts: [call, "If they had stayed one more night:\n[[fact:5]]"] });
  const out = await t.run();
  expect(t.seen.write[1]).toContain('"put":"[[fact:5]]"');
  expect(out.kind === "reply" && out.text).toContain("refund €35.40 for the night not stayed");
  expect(out.toolLog.map((l) => l.name)).toEqual(["get_booking", "get_payment_status", "calculate", "calculate"]);
});

describe("time", () => {
  const turn = (chat: ChatFn, times: { lastTryMs: number; turnMs: number }) =>
    answerHost({
      turns: [{ role: "user", content: `They left ${NINE_B} early` }],
      models: [{ ref: "m", read: chat, write: chat }],
      checkers: [{ ref: "m", chat }],
      profile: evalProfile(knowledge, { id: "t", category: "money", turns: [], expect: {}, bookings: [evalBooking(NINE_B)] }),
      toolContext: (language) => language,
      contents: knowledge,
      contextNote: TODAY,
      times,
    });

  test("no new try once it is late", async () => {
    const t = scripted({ drafts: ["Half."], verdicts: [{ supported: false }] });
    expect(await turn(t.chat, { lastTryMs: -1, turnMs: 1000 })).toMatchObject({ kind: "reply", tries: 1 });
  });

  test("a hand-off when it takes too long, with what was looked up", async () => {
    const t = scripted({ drafts: ["So:"] });
    const slow: ChatFn = (m) => (m[0]!.content === CHECK_PROMPT ? new Promise(() => {}) : t.chat(m));
    const out = await turn(slow, { lastTryMs: 10, turnMs: 30 });
    expect(out).toMatchObject({ kind: "escalate", code: "unavailable", tries: 1, usage: { modelCalls: 2 } });
    expect(out.toolLog.length).toBeGreaterThan(0);
  });
});

test("the current rules' calculation can stand in for a range of tax", async () => {
  // Where the town taxes nights not stayed, the lines carry both amounts and nothing is typed.
  const booking = { ...evalBooking(NINE_B), state: NINE_B_NOW({ unstayedTaxCents: 885 }) };
  expect(check("So:", await roomFor([early], [booking]))).toEqual([]);
});
