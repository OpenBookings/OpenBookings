import type { ModelEntry } from "@openbookings/ai";
import { modelChat } from "./agent/loop";
import { systemPrompt } from "./agent/prompt";
import { askForm, readingSchema, readMessages, readToolSchemas } from "./host/room/reading";
import { fillRoom } from "./host/room/room";
import { CHECK_THINKING, checkMessages, checkToolSchemas, readAgain } from "./host/room/second-reader";
import { currentRules } from "./knowledge";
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
      { role: "system", content: systemPrompt(currentRules()) },
      { role: "user", content: ASKS_PERSON },
    ]);
    if (!toolCalls?.some((c) => c.function.name === "escalate_to_human")) throw new Error("it did not hand off to a person when asked");
  });
}

/** The same for Roy's models and the second reader's: each has to fill in its own form. */
export async function checkRoyModels(models: ModelEntry[], checkers: ModelEntry[], report?: Report): Promise<void> {
  await Promise.all([checkReading(models, report), checkVerdict(checkers, report)]);
}

const noUsage = () => ({ modelCalls: 0, promptTokens: 0, completionTokens: 0 });

async function checkReading(models: ModelEntry[], report?: Report): Promise<void> {
  await checkEach(models, " (Roy)", report, async ({ ref, model }) => {
    let problem: unknown;
    const chat = modelChat(model, { toolSchemas: readToolSchemas }, { mustCall: true });
    const reading = await askForm([{ ref, chat }], readMessages([{ role: "user", content: ASKS_PERSON }], "", ""), readingSchema, {
      usage: noUsage(),
      onError: (err) => (problem = err),
    });
    if (problem) throw problem;
    if (!reading?.questions.some((q) => q.kind === "person")) throw new Error("it did not read that the host asks for a person");
  });
}

/** An amount nothing was looked up for: the second reader must not let it go. */
async function checkVerdict(models: ModelEntry[], report?: Report): Promise<void> {
  const question = "What does OpenBookings charge me when a guest cancels?";
  const room = await fillRoom(
    { language: "en", questions: [{ question, kind: "rule" }] },
    { execute: async () => ({ ok: false, error: "not used" }), conversation: [question] },
  );
  const messages = checkMessages([{ role: "user", content: question }], room, "We charge you a fine of 500 euros for every cancellation.", { contextNote: "", after: null });
  await checkEach(models, " (Roy's second reader)", report, async ({ ref, model }) => {
    let problem: unknown;
    const chat = modelChat(model, { toolSchemas: checkToolSchemas }, { mustCall: true, thinking: CHECK_THINKING });
    const verdict = await readAgain([{ ref, chat }], messages, { usage: noUsage(), onError: (err) => (problem = err) });
    if (problem) throw problem;
    if (verdict?.supported !== false) throw new Error("it let a made-up amount go");
  });
}

type Report = (err: Error) => void;
const ASKS_PERSON = "I don't want to talk to a bot. Please put me through to a person on your team.";

async function checkEach(models: ModelEntry[], what: string, report: Report = (err) => reportError(err, { area: "model-check" }), check: (m: ModelEntry) => Promise<void>) {
  const once = models.filter((m, i) => models.findIndex((x) => x.ref === m.ref) === i);
  await Promise.all(
    once.map(async (m) => {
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
