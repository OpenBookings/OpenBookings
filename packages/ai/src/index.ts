/**
 * The one door to the AI SDK. Apps and other packages import from here, never
 * from "ai" or "@ai-sdk/*" directly (no-gateway.test.ts enforces it), so every
 * model comes from the configured list and nothing reaches the Vercel gateway.
 */
export { generateText, jsonSchema, NoOutputGeneratedError, streamText, tool, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
export { PROVIDERS, modelListFromEnv, parseModelList, type ModelRef, type ProviderName } from "./config";
export {
  Cooldowns,
  FAILOVER_COOLDOWN_MS,
  isFailoverError,
  sharedCooldowns,
  tryOrder,
  withFailover,
} from "./failover";
export {
  PROVIDER_ENV,
  SCALEWAY_AI_DEFAULT_BASE_URL,
  loadModelList,
  loadModels,
  promptCacheOptions,
  requiredModelEnv,
  type ModelEntry,
} from "./providers";
