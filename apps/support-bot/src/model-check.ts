import type { ModelEntry } from "@openbookings/ai";
import { modelChat } from "./agent/loop";
import { SYSTEM_PROMPT } from "./agent/prompt";
import { askForm, readingSchema, readMessages, readToolSchemas } from "./host/room/reading";
import { reportError } from "./observability";

/**
 * One real call to each model in AI_MODELS when the bot starts. Any model can
 * be configured, and one may refuse the settings or tools we send; this says so
 * at the restart that brought it in, not on a host's first message. Asking for
 * a person covers the key, the model, our settings, the tools and the hand-off
 * at once. Reports and never throws: a provider that is down for a moment must
 * not keep the bot from starting.
 */
export async function checkModels(models: ModelEntry[], report?: Report): Promise<void> {
  await checkEach(models, "", report, async ({ model }) => {
    const { toolCalls } = await modelChat(model)([
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: ASKS_PERSON },
    ]);
    if (!toolCalls?.some((c) => c.function.name === "escalate_to_human")) throw new Error("it did not hand off to a person when asked");
  });
}

/** The same for Roy's models and the second reader's: both have to fill in a form. */
export async function checkRoyModels(models: ModelEntry[], report?: Report): Promise<void> {
  const once = models.filter((m, i) => models.findIndex((x) => x.ref === m.ref) === i);
  await checkEach(once, " (Roy)", report, async ({ ref, model }) => {
    let problem: unknown;
    const chat = modelChat(model, { toolSchemas: readToolSchemas }, { mustCall: true });
    const reading = await askForm([{ ref, chat }], readMessages([{ role: "user", content: ASKS_PERSON }], "", ""), readingSchema, {
      usage: { modelCalls: 0, promptTokens: 0, completionTokens: 0 },
      onError: (err) => (problem = err),
    });
    if (problem) throw problem;
    if (!reading?.questions.some((q) => q.kind === "person")) throw new Error("it did not read that the host asks for a person");
  });
}

type Report = (err: Error) => void;
const ASKS_PERSON = "I don't want to talk to a bot. Please put me through to a person on your team.";

async function checkEach(models: ModelEntry[], what: string, report: Report = (err) => reportError(err, { area: "model-check" }), check: (m: ModelEntry) => Promise<void>) {
  await Promise.all(
    models.map(async (m) => {
      const ref = `${m.ref}${what}`;
      try {
        await check(m);
        console.log("model check: %s OK", ref);
      } catch (err) {
        const failure = new Error(`Model check failed for ${ref}: ${err instanceof Error ? err.message : String(err)}`);
        console.error(failure.message);
        report(failure);
      }
    }),
  );
}
