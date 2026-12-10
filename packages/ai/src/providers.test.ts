import { describe, expect, test } from "bun:test";
import { generateText } from "ai";
import { loadModelList, loadModels, promptCacheOptions, requiredModelEnv } from "./providers";

describe("loadModels", () => {
  test("builds each configured model with its own provider", () => {
    const models = loadModels({
      AI_MODELS: "mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct,openai-compatible:llama3.3:70b",
      MISTRAL_API_KEY: "k",
      SCALEWAY_AI_API_KEY: "k",
      OPENAI_COMPATIBLE_BASE_URL: "http://localhost:11434/v1",
    });
    expect(models.map((m) => m.ref)).toEqual([
      "mistral:mistral-small-2603",
      "scaleway:llama-3.3-70b-instruct",
      "openai-compatible:llama3.3:70b",
    ]);
    const described = models.map((m) => {
      const model = m.model as { provider: string; modelId: string };
      return `${model.provider} ${model.modelId}`;
    });
    expect(described[0]).toBe("mistral.chat mistral-small-2603");
    expect(described[1]).toStartWith("scaleway");
    expect(described[2]).toBe("openai-compatible.chat llama3.3:70b");
  });

  test("a provider without its key fails at load, naming the variable", () => {
    expect(() => loadModels({ AI_MODELS: "scaleway:x" })).toThrow("SCALEWAY_AI_API_KEY is not set");
    expect(() => loadModelList("openai-compatible:x", {})).toThrow("OPENAI_COMPATIBLE_BASE_URL is not set");
  });

  test("requiredModelEnv lists the keys of the providers in use, once each", () => {
    expect(requiredModelEnv({ AI_MODELS: "mistral:a,mistral:b,scaleway:c" })).toEqual([
      "MISTRAL_API_KEY",
      "SCALEWAY_AI_API_KEY",
    ]);
  });
});

describe("bare string model ids", () => {
  test("are refused instead of going to the Vercel AI Gateway", async () => {
    const run = generateText({ model: "mistral/mistral-small", prompt: "hi", maxRetries: 0 });
    expect(run).rejects.toThrow("would go to the Vercel AI Gateway");
  });
});

test("promptCacheOptions keys the cache for Mistral only, and only with a key", () => {
  expect(promptCacheOptions("support-7")).toEqual({ mistral: { promptCacheKey: "support-7" } });
  expect(promptCacheOptions(undefined)).toBeUndefined();
});
