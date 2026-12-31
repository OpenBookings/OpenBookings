/**
 * Which language models a feature may use, in the order to try them.
 *
 * One variable lists them: `AI_MODELS="mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct"`.
 * Each entry is `<provider>:<model id>`, split at the first colon only, so a
 * model id may contain colons of its own (Ollama's `llama3.3:70b`).
 */

/** The providers an entry may name. Each one reads its own key (see providers.ts). */
export const PROVIDERS = ["mistral", "scaleway", "openai-compatible"] as const;

export type ProviderName = (typeof PROVIDERS)[number];

export type ModelRef = {
  provider: ProviderName;
  modelId: string;
  /** `provider:modelId`, as written in AI_MODELS. What usage records store. */
  ref: string;
};

const isProvider = (v: string): v is ProviderName => (PROVIDERS as readonly string[]).includes(v);

/** Parses one AI_MODELS value. Throws, naming the bad entry, on anything it can't read. */
export function parseModelList(raw: string, variable = "AI_MODELS"): ModelRef[] {
  const entries = raw
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  if (entries.length === 0) throw new Error(`${variable} lists no models`);

  const seen = new Set<string>();
  return entries.map((entry) => {
    const colon = entry.indexOf(":");
    const provider = colon > 0 ? entry.slice(0, colon).trim() : "";
    const modelId = colon > 0 ? entry.slice(colon + 1).trim() : "";
    if (!provider || !modelId) {
      throw new Error(`${variable}: "${entry}" is not <provider>:<model>, e.g. mistral:mistral-small-2603`);
    }
    if (!isProvider(provider)) {
      throw new Error(`${variable}: unknown provider "${provider}" in "${entry}" (known: ${PROVIDERS.join(", ")})`);
    }
    const ref = `${provider}:${modelId}`;
    if (seen.has(ref)) throw new Error(`${variable} lists ${ref} twice`);
    seen.add(ref);
    return { provider, modelId, ref };
  });
}

/**
 * The model list from the environment. AI_MODELS wins; without it, an install
 * configured before AI_MODELS existed keeps working on MISTRAL_MODEL alone.
 * `variable` names a list for one job (such as AI_HOST_MODELS) that wins when set.
 */
export function modelListFromEnv(env: Record<string, string | undefined> = process.env, variable?: string): ModelRef[] {
  const own = variable && env[variable]?.trim();
  if (own) return parseModelList(own, variable);
  const list = env.AI_MODELS?.trim();
  if (list) return parseModelList(list);
  const legacy = env.MISTRAL_MODEL?.trim();
  if (legacy) return parseModelList(`mistral:${legacy}`, "MISTRAL_MODEL");
  throw new Error("AI_MODELS is not set (e.g. AI_MODELS=mistral:mistral-small-2603)");
}
