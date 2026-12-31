import { createMistral } from "@ai-sdk/mistral";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { modelListFromEnv, parseModelList, type ModelRef, type ProviderName } from "./config";

/**
 * Every model comes from here, built from a ModelRef: never from a bare string.
 *
 * The AI SDK resolves a bare string model id (`model: "openai/gpt-4o"`)
 * through `globalThis.AI_SDK_DEFAULT_PROVIDER`, and when that is unset,
 * through the Vercel AI Gateway, which would send the request (and the
 * conversation in it) to a vendor we don't use. Importing this package sets
 * the global to a provider that refuses every model, so a bare string fails
 * loudly instead. `no-gateway.test.ts` also refuses gateway imports.
 */
const refuseBareStrings = (kind: string) => (modelId: string): never => {
  throw new Error(
    `The AI SDK was given the bare ${kind} id "${modelId}". Take models from @openbookings/ai (loadModels), ` +
      "never a string: a string would go to the Vercel AI Gateway.",
  );
};

globalThis.AI_SDK_DEFAULT_PROVIDER = {
  specificationVersion: "v4",
  languageModel: refuseBareStrings("language model"),
  embeddingModel: refuseBareStrings("embedding model"),
  imageModel: refuseBareStrings("image model"),
} as NonNullable<typeof globalThis.AI_SDK_DEFAULT_PROVIDER>;

/** Scaleway Generative APIs, OpenAI-compatible, in Paris (fr-par). */
export const SCALEWAY_AI_DEFAULT_BASE_URL = "https://api.scaleway.ai/v1";

/** A model ready to call, with the ref it was configured as. */
export type ModelEntry = ModelRef & { model: LanguageModel };

type Env = Record<string, string | undefined>;

/** The variables each provider reads. A missing required one fails at startup. */
export const PROVIDER_ENV: Record<ProviderName, { required: string[]; optional: string[] }> = {
  mistral: { required: ["MISTRAL_API_KEY"], optional: [] },
  scaleway: { required: ["SCALEWAY_AI_API_KEY"], optional: ["SCALEWAY_AI_BASE_URL"] },
  // Ollama and most local servers need no key.
  "openai-compatible": { required: ["OPENAI_COMPATIBLE_BASE_URL"], optional: ["OPENAI_COMPATIBLE_API_KEY"] },
};

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function buildModel(ref: ModelRef, env: Env): LanguageModel {
  switch (ref.provider) {
    case "mistral":
      return createMistral({ apiKey: required(env, "MISTRAL_API_KEY") })(ref.modelId);
    case "scaleway":
      return createOpenAICompatible({
        name: "scaleway",
        baseURL: env.SCALEWAY_AI_BASE_URL?.trim() || SCALEWAY_AI_DEFAULT_BASE_URL,
        apiKey: required(env, "SCALEWAY_AI_API_KEY"),
        includeUsage: true,
      }).chatModel(ref.modelId);
    case "openai-compatible":
      return createOpenAICompatible({
        name: "openai-compatible",
        baseURL: required(env, "OPENAI_COMPATIBLE_BASE_URL"),
        apiKey: env.OPENAI_COMPATIBLE_API_KEY?.trim() || undefined,
        includeUsage: true,
      }).chatModel(ref.modelId);
  }
}

/**
 * The configured models, in order, ready to call. Throws when the list can't
 * be read or a provider's key is missing, so a bad configuration fails at
 * startup rather than on the first request. `variable`: see modelListFromEnv.
 */
export function loadModels(env: Env = process.env, variable?: string): ModelEntry[] {
  return modelListFromEnv(env, variable).map((ref) => ({ ...ref, model: buildModel(ref, env) }));
}

/** Like loadModels, for an explicit list (scripts, evals). */
export function loadModelList(list: string, env: Env = process.env): ModelEntry[] {
  return parseModelList(list).map((ref) => ({ ...ref, model: buildModel(ref, env) }));
}

/** Every variable the configured models need, those of the lists in `variables` included: for a service's startup check. */
export function requiredModelEnv(env: Env = process.env, variables: string[] = []): string[] {
  const lists = [undefined, ...variables].flatMap((v) => modelListFromEnv(env, v));
  const providers = new Set(lists.map((r) => r.provider));
  return [...providers].flatMap((p) => PROVIDER_ENV[p].required);
}

/**
 * Provider options for prompt caching. Mistral reuses the cached start of a
 * prompt sent with the same key (billed at a fraction); the key must be stable
 * and hold no personal data. Other providers ignore the `mistral` entry.
 */
export function promptCacheOptions(cacheKey: string | undefined) {
  return cacheKey ? { mistral: { promptCacheKey: cacheKey } } : undefined;
}
