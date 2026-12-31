import { describe, expect, test } from "bun:test";
import { modelListFromEnv, parseModelList } from "./config";

describe("parseModelList", () => {
  test("reads the entries in order", () => {
    expect(parseModelList("mistral:mistral-small-2603, scaleway:llama-3.3-70b-instruct")).toEqual([
      { provider: "mistral", modelId: "mistral-small-2603", ref: "mistral:mistral-small-2603" },
      { provider: "scaleway", modelId: "llama-3.3-70b-instruct", ref: "scaleway:llama-3.3-70b-instruct" },
    ]);
  });

  test("splits at the first colon only, so a model id may hold its own", () => {
    expect(parseModelList("openai-compatible:llama3.3:70b")[0]).toMatchObject({
      provider: "openai-compatible",
      modelId: "llama3.3:70b",
    });
  });

  test("refuses an empty list, a missing part, an unknown provider and a repeat", () => {
    expect(() => parseModelList(" , ")).toThrow("lists no models");
    expect(() => parseModelList("mistral-small-2603")).toThrow("is not <provider>:<model>");
    expect(() => parseModelList("mistral:")).toThrow("is not <provider>:<model>");
    expect(() => parseModelList("openai:gpt-4o")).toThrow('unknown provider "openai"');
    // A bare "provider/model" string is what the Vercel gateway takes; it must never parse.
    expect(() => parseModelList("mistral/mistral-small")).toThrow("is not <provider>:<model>");
    expect(() => parseModelList("mistral:a,mistral:a")).toThrow("twice");
  });
});

describe("modelListFromEnv", () => {
  test("AI_MODELS wins over MISTRAL_MODEL", () => {
    const list = modelListFromEnv({ AI_MODELS: "scaleway:x", MISTRAL_MODEL: "mistral-small-2603" });
    expect(list.map((m) => m.ref)).toEqual(["scaleway:x"]);
  });

  test("an install set up before AI_MODELS keeps working on MISTRAL_MODEL", () => {
    expect(modelListFromEnv({ MISTRAL_MODEL: " mistral-small-2603 " }).map((m) => m.ref)).toEqual([
      "mistral:mistral-small-2603",
    ]);
  });

  test("a list for one job wins when it is set, and its mistakes name it", () => {
    const env = { AI_MODELS: "mistral:a", AI_HOST_MODELS: "scaleway:x" };
    expect(modelListFromEnv(env, "AI_HOST_MODELS").map((m) => m.ref)).toEqual(["scaleway:x"]);
    expect(modelListFromEnv({ ...env, AI_HOST_MODELS: " " }, "AI_HOST_MODELS").map((m) => m.ref)).toEqual(["mistral:a"]);
    expect(() => modelListFromEnv({ ...env, AI_HOST_MODELS: "nope" }, "AI_HOST_MODELS")).toThrow("AI_HOST_MODELS");
  });

  test("neither set is an error naming AI_MODELS", () => {
    expect(() => modelListFromEnv({})).toThrow("AI_MODELS is not set");
  });
});
