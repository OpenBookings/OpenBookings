import { expect, it } from "bun:test";
import type { ModelEntry } from "@openbookings/ai";
import { APICallError, MockLanguageModelV4 } from "@openbookings/ai/testing";
import "./testing/mocks";

const { checkModels } = await import("./model-check");

type Answer = NonNullable<ConstructorParameters<typeof MockLanguageModelV4>[0]>["doGenerate"];

const entry = (modelId: string, doGenerate: Answer): ModelEntry => ({
  provider: "mistral",
  modelId,
  ref: `mistral:${modelId}`,
  model: new MockLanguageModelV4({ modelId, doGenerate }),
});

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

it("reports each model that refuses our call or can't hand off, by name, and never throws", async () => {
  const reported: string[] = [];
  await checkModels(
    [
      entry("good", {
        content: [{ type: "tool-call", toolCallId: "abcDEF123", toolName: "escalate_to_human", input: "{}" }],
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        usage,
        warnings: [],
      }),
      entry("refuses", async () => {
        throw new APICallError({ message: "temperature is refused", url: "https://x", requestBodyValues: {}, statusCode: 400 });
      }),
      entry("chatty", {
        content: [{ type: "text", text: "I can help you myself!" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      }),
    ],
    (err) => reported.push(err.message),
  );
  expect(reported.sort()).toEqual([
    "Model check failed for mistral:chatty: it did not hand off to a person when asked",
    "Model check failed for mistral:refuses: temperature is refused",
  ]);
});
