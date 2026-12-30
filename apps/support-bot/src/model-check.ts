import type { ModelEntry } from "@openbookings/ai";
import { modelChat } from "./agent/loop";
import { SYSTEM_PROMPT } from "./agent/prompt";
import { reportError } from "./observability";

/**
 * One real call to each model in AI_MODELS when the bot starts. Any model can
 * be configured, and one may refuse the settings or tools we send; this says so
 * at the restart that brought it in, not on a host's first message. Asking for
 * a person covers the key, the model, our settings, the tools and the hand-off
 * at once. Reports and never throws: a provider that is down for a moment must
 * not keep the bot from starting.
 */
export async function checkModels(models: ModelEntry[], report: (err: Error) => void = (err) => reportError(err, { area: "model-check" })): Promise<void> {
  await Promise.all(
    models.map(async ({ ref, model }) => {
      try {
        const { toolCalls } = await modelChat(model)([
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: "I don't want to talk to a bot. Please put me through to a person on your team." },
        ]);
        if (!toolCalls?.some((c) => c.function.name === "escalate_to_human")) throw new Error("it did not hand off to a person when asked");
        console.log("model check: %s OK", ref);
      } catch (err) {
        const failure = new Error(`Model check failed for ${ref}: ${err instanceof Error ? err.message : String(err)}`);
        console.error(failure.message);
        report(failure);
      }
    }),
  );
}
