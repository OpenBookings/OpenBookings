import { describe, expect, test } from "bun:test";
import { sharedCooldowns } from "@openbookings/ai";
import type { ChatFn, ChatResponse } from "../../agent/loop";
import { evalBooking, NINE_B_NOW } from "../../evals/bookings";
import { evalProfile, runCase } from "../../evals/behaviour";
import type { BehaviourCase } from "../../evals/behaviour-set";
import { loadKnowledge } from "../../knowledge/sources";
import { readsFirst, verdict } from "../../testing/mocks";
import { answerHost } from "./answer";
import { checkReply } from "./checks";
import { fixedLines } from "./fixed-lines";
import { numbersIn } from "./numbers";
import { place } from "./place";
import { READ_PROMPT, type Question, type Reading } from "./reading";
import { fillRoom, lookUpInto, type Room } from "./room";
import { CHECK_PROMPT, type Verdict } from "./second-reader";

const knowledge = loadKnowledge({ docs: "https://docs.example", web: "https://web.example", business: "https://biz.example" }).host;
const NINE_B = "OB-9BF6-209D";
const TODAY = "Today is 2026-12-30.";
const early: Question = { question: "What do I refund?", kind: "booking_money", booking_reference: NINE_B, situation: "left_early", left_on: "2026-12-16" };
const howTo: Question = { question: "How do reviews work?", kind: "how_to", search: "how reviews work" };

async function roomFor(questions: Question[], bookings = [evalBooking(NINE_B)], language = "en", conversation?: string[]): Promise<Room> {
  const c: BehaviourCase = { id: "t", category: "money", turns: [], expect: {}, bookings };
  const reading: Reading = { language, questions };
  return fillRoom(reading, { execute: (n, a) => evalProfile(knowledge, c).executeTool(n, a, language as "en"), conversation: conversation ?? questions.map((q) => q.booking_reference ?? "") });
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
    ["€590 per night, 3 guests per night, open 24 hours a day", []],
    ["€ 590 per nacht, 3 gasten per nacht, 24 uur per dag", []],
    ["590 € pro Nacht, 24 Stunden am Tag", []],
    ["590 € par nuit, 3 clients par nuit, 24 heures par jour", []],
    ["Step 2 may take a while; the 2 may be the same", []],
    ["on 2 May", ["date:05-02"]],
    ["on 24/12, by phone 24/7", ["date:12-24"]],
    ["15 per cent", ["percent:15"]],
    ["one night early", ["nights:1"]],
    ["eleven nights, elf nachten, douze nuits", ["nights:11", "nights:12"]],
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

describe("placeholders written another way", () => {
  test("a numbered line, or a line with its source behind it, is a line on its own", async () => {
    const room = await roomFor([{ ...early, search: "guest left early refund" }]);
    const placed = place("1. [[fact:1]]\n2) [[fact:2]] [[text:1]]\n[[fact:3]] ([[text:1]])", room, "");
    expect(placed.inSentence).toBe(false);
    expect(placed.text).toContain(`for the 2 nights not stayed.\n\n[${room.texts[0]!.title}]`);
    expect(placed.text).not.toMatch(/^(1\.|2\)|\()/m);
  });

  test("a button inside bold text or after an apostrophe leaves the text around it whole", async () => {
    const room = await roomFor([early]);
    const first = (draft: string) => place(draft, room, "[[").text.split("\n")[0];
    expect(first("**Open [[button:Refund booking]] first**")).toBe("**Open Refund booking first**");
    expect(first("**Open [[button:Refund booking]]**")).toBe("**Open Refund booking**");
    expect(first("Cliquez sur l'[[button:Refund booking]].")).toBe("Cliquez sur l'**Refund booking**.");
    expect(first('Use "[[button:Refund booking]]".')).toBe("Use **Refund booking**.");
  });

  test("a how-to about no booking can name any button of the app", async () => {
    expect(check("Use [[button:Refund booking]]. [[text:1]]", await roomFor([howTo]))).toEqual([]);
  });
});

describe("two bookings", () => {
  const OTHER = "OB-41D0-77C2";
  const both = [evalBooking(NINE_B), evalBooking(OTHER)];
  const other = { ...early, booking_reference: OTHER };

  test("a line said about one booking doesn't count for another", async () => {
    const first = place("So:", await roomFor([early]), "").text;
    expect(first).not.toContain(NINE_B);
    const byReference = await roomFor([other], both, "en", [NINE_B, first, OTHER]);
    expect(place("And:", byReference, first).text).toContain(`- ${OTHER}: Tourist tax`);
    const byName = await roomFor([{ ...early, booking_reference: undefined, guest_name: "Kim" }], [evalBooking(NINE_B), evalBooking(OTHER, {}, "Kim Example")], "en", [NINE_B, first, "And Kim?"]);
    expect(place("And:", byName, first).text).toContain(`- ${OTHER}: Tourist tax`);
  });

  test("a button of one booking isn't offered for the other", async () => {
    const room = await roomFor([early, other], both);
    const mine = room.bookings.find((b) => b.booking_reference === NINE_B)!;
    room.bookings.find((b) => b.booking_reference === OTHER)!.buttons_for_host = [];
    expect(mine.buttons_for_host.map((b) => b.button)).toContain("Refund booking");
    expect(check(`For ${NINE_B}, use [[button:Refund booking]].`, room)).toEqual([]);
    expect(check(`For ${OTHER}, use [[button:Refund booking]].`, room)).toEqual(["button"]);
    expect(check(`For ${OTHER}, use **Refund booking**.`, room)).toEqual(["button"]);
    expect(check("Use [[button:Refund booking]].", room)).toEqual(["button"]);
    expect(check(`For ${NINE_B}:\nuse [[button:Refund booking]].`, room)).toEqual([]);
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
    ["having done it, in Dutch", "Ik heb de boeking geannuleerd.", "offers_to_act"],
    ["having done it, in German", "Ich habe die Kurtaxe erstattet.", "offers_to_act"],
    ["having done it, in French", "J'ai remboursé la taxe.", "offers_to_act"],
    ["going to do it", "I've gone ahead with it.", "offers_to_act"],
    ["going to do it, in Dutch", "Ik annuleer de boeking voor je.", "offers_to_act"],
    ["going to do it, in German", "Ich storniere die Buchung für Sie.", "offers_to_act"],
    ["going to do it, in French", "Je vais rembourser la taxe.", "offers_to_act"],
    ["an amount stuck to EUR", "You refund EUR99.", "number"],
  ])("%s", async (_, draft, code) => {
    expect(check(draft, await roomFor([early]))).toContain(code as never);
  });

  test("a rule without its text, and money without a line", async () => {
    expect(check("Guests can leave one.", await roomFor([howTo]))).toEqual(["no_text"]);
    expect(check("Guests can leave one. [[text:1]]", await roomFor([howTo]))).toEqual([]);
    const early2 = await roomFor([{ ...early, left_on: "2026-12-30" }]);
    early2.facts = (await roomFor([early])).facts.map((f) => ({ ...f, byRoy: true }));
    expect(check("It is on the booking page.", early2)).toEqual(["no_line"]);
    expect(check("[[fact:2]]", early2)).toEqual([]);
  });

  test("but not where the right answer has neither", async () => {
    const costs = await roomFor([{ question: "What did the guest pay?", kind: "booking_money", booking_reference: NINE_B }]);
    expect(check("They paid when they booked.", costs)).toEqual([]);
    const terms = await roomFor([{ question: "Is it refundable?", kind: "rule", booking_reference: NINE_B, search: "non-refundable" }]);
    expect(check("It follows the terms on the booking.", terms)).toEqual([]);
    expect(check('I don\'t have information about that. Use "Talk to a person" if you need it.', await roomFor([howTo]))).toEqual([]);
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
    "Check-in ist ab 15.00 Uhr.",
    "They have room 12\n* 2 nights left",
    "Can I refund it later? Yes, until the stay is over.",
    "Kann ich sonst noch etwas für Sie erledigen?",
    "Kan ik verder nog iets voor je regelen?",
    "Ik annuleer zelf geen boekingen.",
    "Je ne peux pas rembourser à votre place.",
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

  test("doesn't judge the line about roles, which code adds under an answer with a button", async () => {
    const role = "If you don't see a button, your role may not allow it.";
    const t = scripted({ drafts: ["Use [[button:Guest left early]]:"], verdicts: [{ supported: false }, {}] });
    const out = await t.run();
    expect(out.kind === "reply" && out.text).toEndWith(role);
    expect(t.seen.check[0]).toContain("**Guest left early**");
    for (const seen of [...t.seen.check, ...t.seen.write]) expect(seen).not.toContain(role);
  });

  test("after three tries a person gets it, with the calculated lines in the room and not sent", async () => {
    const t = scripted({ drafts: ["You must refund half."], verdicts: [{ supported: false }] });
    const out = await t.run();
    expect(t.seen.check).toHaveLength(3);
    expect(out).toMatchObject({ kind: "escalate", code: "cant_answer", tries: 3, roomConfirmed: true });
    expect(out).not.toHaveProperty("reply");
    expect(JSON.stringify(out.room?.facts)).toContain("Tourist tax: refund €70.80");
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
    expect(never.kind === "escalate" && never.reason).toContain("couldn't find the booking");
  });

  test("when only code said no, nothing goes out and nothing is read", async () => {
    const drafts = ["You refund €99.00."];
    const t = scripted({ drafts });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "escalate", code: "check_amount", rejectedBy: ["number", "number", "number"], roomConfirmed: false });
    expect(out).not.toHaveProperty("reply");
    expect(t.seen.check).toHaveLength(0);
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

describe("before the payout card", () => {
  const payout: Partial<Question> = { question: "When is it paid out?", kind: "payout" };
  const card = (args: Record<string, unknown> = {}): ChatResponse => ({ content: null, toolCalls: [{ id: "p", function: { name: "point_to_stripe", arguments: args } }] });

  test("the other questions still need their answer", async () => {
    const skipped = scripted({ readings: [[howTo, payout]], drafts: ["Payouts are in Stripe. [[text:1]]", "Guests can leave one. [[text:1]]"], verdicts: [{ all_answered: false }, {}] });
    expect(await skipped.run()).toMatchObject({ kind: "card", tries: 2, rejectedBy: ["skipped"] });
    expect(skipped.seen.check[0]).toContain("After this reply: a fixed message about payouts");
  });

  test("a card Roy picks himself is read, with the calculated lines", async () => {
    const t = scripted({ drafts: [card()] });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "card", rejectedBy: [] });
    expect(out.kind === "card" && out.reply).toContain("Tourist tax: refund €70.80");
    const wrong = await scripted({ readings: [[howTo]], drafts: [card(), "Guests can leave one. [[text:1]]"], verdicts: [{ all_answered: false }, {}] }).run();
    expect(wrong).toMatchObject({ kind: "reply", rejectedBy: ["skipped"] });
  });
});

describe("a model that fails or rambles", () => {
  test("a verdict with a long explanation still counts", async () => {
    const out = await scripted({ drafts: ["Half.", "So:"], verdicts: [{ supported: false, why: "x".repeat(2000) }, {}] }).run();
    expect(out).toMatchObject({ kind: "reply", tries: 2, rejectedBy: ["unsupported"] });
  });

  test("when no model can write, the record stays and nothing goes out", async () => {
    const t = scripted({ drafts: ["Half."], verdicts: [{ supported: false }, {}] });
    let writes = 0;
    const failing: ChatFn = async (m) => {
      if (m[0]!.content !== READ_PROMPT && m[0]!.content !== CHECK_PROMPT && ++writes > 1) throw new Error("down");
      return t.chat(m);
    };
    const c: BehaviourCase = { id: "t", category: "money", turns: [`They left ${NINE_B} early`], expect: {}, bookings: [evalBooking(NINE_B)] };
    const out = await runCase(c, { read: failing, write: failing, check: failing }, knowledge);
    expect(out).toMatchObject({ kind: "escalate", code: "unavailable", questionKinds: ["booking_money"], tries: 2, rejectedBy: ["unsupported"], usage: { modelCalls: 3 } });
    expect(out).not.toHaveProperty("reply");
    expect(out.room?.facts).toHaveLength(1);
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

  test("without an answer the host gets no bare lines; they are for the person who takes over", async () => {
    const t = scripted({ drafts: [handOffCall({})] });
    const out = await t.run();
    expect(out).toMatchObject({ kind: "escalate", reason: "unsure" });
    expect(out).not.toHaveProperty("reply");
    expect(out.room?.facts).toHaveLength(1);
    expect(t.seen.check).toHaveLength(0);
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

test("two refunds with a line in common each keep their own placeholders", async () => {
  const room = await roomFor([early]);
  const c: BehaviourCase = { id: "t", category: "money", turns: [], expect: {}, bookings: [evalBooking(NINE_B)] };
  const execute = lookUpInto(room, (n, a) => evalProfile(knowledge, c).executeTool(n, a, "en"));
  const refund = async (refund_tourist_tax: boolean) => {
    const e = await execute("calculate", { booking_reference: NINE_B, situation: "refund_amount", room_price: "100", refund_tourist_tax, whole_booking: true });
    return (e as unknown as { result: { lines: { put: string; says: string }[] } }).result.lines;
  };
  const [without, withTax] = [await refund(false), await refund(true)];
  const shared = withTax.find((l) => without.some((w) => w.says === l.says))!;
  expect(shared).toBeDefined();
  const { text } = place(`With the tax:\n${shared.put}`, room, "");
  for (const l of withTax) expect(text).toContain(l.says);
  expect(without.map((l) => l.put)).not.toContain(shared.put);
});

test("says what Roy is on, step by step", async () => {
  const steps: string[] = [];
  const c: BehaviourCase = { id: "t", category: "money", turns: [], expect: {}, bookings: [evalBooking(NINE_B)] };
  const { chat } = scripted({ drafts: ["Half.", "So:"], verdicts: [{ supported: false }, {}] });
  await answerHost({
    turns: [{ role: "user", content: `They left ${NINE_B} early` }],
    models: [{ ref: "m", read: chat, write: chat }],
    checkers: [{ ref: "m", chat }],
    profile: evalProfile(knowledge, c),
    toolContext: (language) => language,
    contents: knowledge,
    contextNote: TODAY,
    onStep: (step) => steps.push(step),
  });
  expect(steps).toEqual(["read", "booking", "payment", "amounts", "write", "check", "write", "check"]);
});

describe("time", () => {
  const evals = evalProfile(knowledge, { id: "t", category: "money", turns: [], expect: {}, bookings: [evalBooking(NINE_B)] });
  const turn = (chat: ChatFn, times: { lastTryMs: number; turnMs: number }, profile = evals) =>
    answerHost({
      turns: [{ role: "user", content: `They left ${NINE_B} early` }],
      models: [{ ref: "m", read: chat, write: chat }],
      checkers: [{ ref: "m", chat }],
      profile,
      toolContext: (language) => language,
      contents: knowledge,
      contextNote: TODAY,
      times,
    });

  test("no new try once it is late: a person takes it", async () => {
    const t = scripted({ drafts: ["Half."], verdicts: [{ supported: false }, {}] });
    expect(await turn(t.chat, { lastTryMs: -1, turnMs: 1000 })).toMatchObject({ kind: "escalate", code: "cant_answer", tries: 1 });
  });

  test("a hand-off when it takes too long, with what was looked up", async () => {
    const t = scripted({ drafts: ["So:"] });
    const slow: ChatFn = (m) => (m[0]!.content === CHECK_PROMPT ? new Promise(() => {}) : t.chat(m));
    const out = await turn(slow, { lastTryMs: 10, turnMs: 30 });
    expect(out).toMatchObject({ kind: "escalate", code: "unavailable", tries: 1, usage: { modelCalls: 2 } });
    expect(out.toolLog.length).toBeGreaterThan(0);
  });

  test("a lookup that hangs: the ones before it still reach the person who takes over", async () => {
    const executeTool: typeof evals.executeTool = (name, args, ctx) => (name === "calculate" ? new Promise(() => {}) : evals.executeTool(name, args, ctx));
    const out = await turn(scripted({ drafts: ["So:"] }).chat, { lastTryMs: 10, turnMs: 30 }, { ...evals, executeTool });
    expect(out).toMatchObject({ kind: "escalate", code: "unavailable", tries: 0 });
    expect(out.toolLog.map((l) => l.name)).toEqual(["get_booking", "get_payment_status"]);
    expect(out.room?.bookings).toHaveLength(1);
  });

  test("every call that came back is counted, and none starts after the hand-off", async () => {
    const t = scripted({ drafts: [{ content: null, toolCalls: [{ id: "c", function: { name: "search_help", arguments: { query: "reviews" } } }] }] });
    let writes = 0;
    let stopped: AbortSignal | undefined;
    const slow: ChatFn = async (m, signal) => {
      if (m[0]!.content === READ_PROMPT) return t.chat(m);
      if (++writes === 1) return { ...(await t.chat(m)), usage: { promptTokens: 100, completionTokens: 10 } };
      stopped = signal;
      await new Promise((r) => setTimeout(r, 60));
      return t.chat(m);
    };
    const out = await turn(slow, { lastTryMs: 1000, turnMs: 30 });
    expect(out).toMatchObject({ kind: "escalate", code: "unavailable", usage: { modelCalls: 2, promptTokens: 100, completionTokens: 10 } });
    expect(stopped?.aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect(writes).toBe(2);
  });
});

test("a model that is slow for Roy stays available to guests", async () => {
  const slow: ChatFn = async () => {
    throw Object.assign(new Error("slow"), { name: "TimeoutError" });
  };
  await runCase({ id: "t", category: "money", turns: [NINE_B], expect: {}, bookings: [evalBooking(NINE_B)] }, { read: slow, write: slow, check: slow }, knowledge);
  const t = scripted({ drafts: ["x"] });
  await runCase({ id: "t", category: "money", turns: [NINE_B], expect: {}, bookings: [evalBooking(NINE_B)] }, { read: t.chat, write: slow, check: t.chat }, knowledge);
  expect(sharedCooldowns.isCooling("eval")).toBe(false);
});

test("the current rules' calculation can stand in for a range of tax", async () => {
  // Where the town taxes nights not stayed, the lines carry both amounts and nothing is typed.
  const booking = { ...evalBooking(NINE_B), state: NINE_B_NOW({ unstayedTaxCents: 885 }) };
  expect(check("So:", await roomFor([early], [booking]))).toEqual([]);
});

test("the checker knows the example reference hosts are shown, so asking for one isn't held against the reply", () => {
  for (const language of ["en", "nl", "de", "fr"] as const) {
    expect(CHECK_PROMPT).toContain(fixedLines(language).needReference.match(/OB-[0-9A-F]{4}-[0-9A-F]{4}/)![0]);
  }
});
