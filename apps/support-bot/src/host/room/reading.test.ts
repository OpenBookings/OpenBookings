import { describe, expect, test } from "bun:test";
import type { ChatFn, LoopUsage } from "../../agent/loop";
import { askForm, readingSchema, readMessages, readToolSchemas, splitTurns } from "./reading";

const form = (args: unknown): ChatFn => async () => ({
  content: null,
  toolCalls: [{ id: "c1", function: { name: "note_questions", arguments: args as Record<string, unknown> } }],
  usage: { promptTokens: 10, completionTokens: 5 },
});
const good = { language: "en", questions: [{ question: "What do we owe?", kind: "booking_money", booking_reference: "OB-9BF6-209D", left_on: null }] };
const usage = (): LoopUsage => ({ modelCalls: 0, promptTokens: 0, completionTokens: 0 });

describe("askForm", () => {
  test("takes the form from the first model, reading null as left out", async () => {
    const u = usage();
    const reading = await askForm([{ ref: "a", chat: form(good) }], [], readingSchema, { usage: u, onError: () => {} });
    expect(reading?.questions[0]).toEqual({ question: "What do we owe?", kind: "booking_money", booking_reference: "OB-9BF6-209D" });
    expect(u).toMatchObject({ modelCalls: 1, promptTokens: 10, completionTokens: 5 });
  });

  test("goes to the next model on a form it can't use, a refusal or an error, and counts what was spent", async () => {
    const errors: unknown[] = [];
    const u = usage();
    const failing: ChatFn = async () => {
      throw new Error("400 tool_choice not supported");
    };
    const models = [
      { ref: "a", chat: form({ language: "en", questions: [] }) },
      { ref: "b", chat: (async () => ({ content: "I can't do that." })) as ChatFn },
      { ref: "c", chat: failing },
      { ref: "d", chat: (async () => ({ content: `Here it is: ${JSON.stringify(good)}` })) as ChatFn },
    ];
    expect((await askForm(models, [], readingSchema, { usage: u, onError: (e) => errors.push(e) }))?.questions).toHaveLength(1);
    expect(errors).toHaveLength(3);
    expect(u).toMatchObject({ modelCalls: 3, modelRef: "d" });
    // A form asked for later, as by a checker, doesn't take over the turn's model.
    await askForm([{ ref: "e", chat: form(good) }], [], readingSchema, { usage: u, onError: () => {} });
    expect(u.modelRef).toBe("d");
  });

  test("is null when no model gives one", async () => {
    expect(await askForm([{ ref: "a", chat: form("nope") }], [], readingSchema, { usage: usage(), onError: () => {} })).toBeNull();
  });
});

test("only the messages since the last answer are the new ones", () => {
  const turns = [
    { role: "user" as const, content: "Old question" },
    { role: "assistant" as const, content: "[OpenBookings support team] We'll return it." },
    { role: "user" as const, content: "Thanks" },
    { role: "user" as const, content: "And the tax?" },
  ];
  expect(splitTurns(turns).asked).toEqual(["Thanks", "And the tax?"]);
  const message = readMessages(turns, "contents", "today").at(-1)!.content;
  expect(message).toContain("Host: Old question\n\n[OpenBookings support team] We'll return it.");
  expect(message).toContain("<new_messages>\nThanks\n\nAnd the tax?\n</new_messages>");
  expect(readMessages([turns[0]!], "contents", "today").at(-1)!.content).not.toContain("conversation_before");
});

test("the model is asked for sections with every question, and a form without them still counts", () => {
  const parameters = readToolSchemas()[0]!.function.parameters as { properties: { questions: { items: { required: string[]; properties: { sections: { description?: string } } } } } };
  const { required, properties } = parameters.properties.questions.items;
  expect(required).toEqual(expect.arrayContaining(["question", "kind", "sections"]));
  expect(properties.sections.description).toContain("contents list");
  expect(readingSchema.safeParse({ language: "en", questions: [{ question: "How do reviews work?", kind: "how_to" }] }).success).toBe(true);
});
