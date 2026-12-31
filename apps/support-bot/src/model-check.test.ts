import { expect, it } from "bun:test";
import type { ModelEntry } from "@openbookings/ai";
import { APICallError, MockLanguageModelV4, streamed } from "@openbookings/ai/testing";
import "./testing/mocks";

const { checkModels, checkRoyModels } = await import("./model-check");

type Answer = NonNullable<ConstructorParameters<typeof MockLanguageModelV4>[0]>["doStream"];

const entry = (modelId: string, doStream: Answer): ModelEntry => ({
  provider: "mistral",
  modelId,
  ref: `mistral:${modelId}`,
  model: new MockLanguageModelV4({ modelId, doStream }),
});

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

it("reports each model that refuses our call or can't hand off, by name, and never throws", async () => {
  const reported: string[] = [];
  await checkModels(
    [
      entry("good", streamed([{ type: "tool-call", toolCallId: "abcDEF123", toolName: "escalate_to_human", input: "{}" }], "tool-calls", usage)),
      entry("refuses", async () => {
        throw new APICallError({ message: "temperature is refused", url: "https://x", requestBodyValues: {}, statusCode: 400 });
      }),
      entry("chatty", streamed([{ type: "text", text: "I can help you myself!" }], "stop", usage)),
    ],
    (err) => reported.push(err.message),
  );
  expect(reported.sort()).toEqual([
    "Model check failed for mistral:chatty: it did not hand off to a person when asked",
    "Model check failed for mistral:refuses: temperature is refused",
  ]);
});

it("Roy's models and the second reader's are each checked once, on their own form", async () => {
  const reported: string[] = [];
  let calls = 0;
  const form = (toolName: string, args: unknown): Answer => async () => {
    calls++;
    return streamed([{ type: "tool-call", toolCallId: "abcDEF123", toolName, input: JSON.stringify(args) }], "tool-calls", usage);
  };
  const reads = (id: string, kind: string) => entry(id, form("note_questions", { language: "en", questions: [{ question: "A person, please", kind }] }));
  const checks = (id: string, supported: boolean) => entry(id, form("give_verdict", { room_fits: true, agrees_with_colleague: true, supported, all_answered: true }));
  const good = reads("good", "person");
  const strict = checks("strict", false);
  await checkRoyModels([good, good, reads("misreads", "how_to")], [strict, strict, checks("lenient", true), good], (err) => reported.push(err.message));
  expect(calls).toBe(5);
  expect(reported.sort()).toEqual([
    // Fills in Roy's form, but gives no verdict.
    expect.stringContaining("Model check failed for mistral:good (Roy's second reader): "),
    "Model check failed for mistral:lenient (Roy's second reader): it let a made-up amount go",
    "Model check failed for mistral:misreads (Roy): it did not read that the host asks for a person",
  ]);
});
