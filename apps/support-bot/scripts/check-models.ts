/**
 * Live check of each language model the support bot may use.
 *
 *   bun run scripts/check-models.ts                                 every model in AI_MODELS, AI_HOST_MODELS and AI_HOST_CHECK_MODELS
 *   bun run scripts/check-models.ts --model scaleway:llama-3.3-70b-instruct   a candidate, before it goes in
 *
 * Per model, four things that fail independently:
 *   1. the key authenticates and the model exists;
 *   2. the tool declarations we generate from Zod are accepted (z.toJSONSchema
 *      output is only validated by the provider's API, never by our tests);
 *   3. the model calls a lookup when the guest gives a booking reference;
 *   4. the model calls escalate_to_human when the guest asks for a person.
 *      A model that can't hand off must not answer guests: this one fails.
 *
 * Run it, and `bun run eval:live --model <ref>`, before adding a model to
 * AI_MODELS. Nothing here touches the database, Stripe or Chatwoot.
 */
import { loadModelList, type ModelEntry } from "@openbookings/ai";
import { modelChat } from "../src/agent/loop";
import { POLICY_VERSION } from "@openbookings/pricing";
import { systemPrompt } from "../src/agent/prompt";
import { guestToolSchemas } from "../src/agent/tools";
import { env } from "../src/env";
import { checkRoyModels } from "../src/model-check";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function ok(label: string, detail = "") {
  console.log(`  \x1b[32mPASS\x1b[0m  ${label}${detail ? ` — ${detail}` : ""}`);
}
function fail(label: string, detail: string) {
  console.log(`  \x1b[31mFAIL\x1b[0m  ${label} — ${detail}`);
}

const candidate = arg("model");
const models: ModelEntry[] = candidate ? loadModelList(candidate) : env.models;
console.log(`\n  tools declared: ${guestToolSchemas().map((t) => t.function.name).join(", ")}`);

let failures = 0;
for (const entry of models) {
  console.log(`\n${entry.ref}\n`);
  const chat = modelChat(entry.model);
  const ask = (content: string) => chat([{ role: "system", content: systemPrompt(POLICY_VERSION) }, { role: "user", content }]);

  // 1 + 2: auth, model, and tool declarations all exercised in one call.
  try {
    const res = await ask("Hi! What time is check-in usually?");
    const text = res.content?.trim() ?? "";
    if (!text && (res.toolCalls?.length ?? 0) === 0) {
      failures++;
      fail("round-trip", "empty response with no tool calls");
      continue;
    }
    ok("auth + model reachable", res.model ?? "");
    ok("tool schemas accepted by the API");
  } catch (err) {
    failures++;
    const message = err instanceof Error ? err.message : String(err);
    fail("auth / model / tool schemas", message.slice(0, 400));
    if (/401|403|unauthor/i.test(message)) console.log(`\n  → check the key for ${entry.provider}\n`);
    if (/model/i.test(message)) console.log(`\n  → is "${entry.modelId}" available on this account?\n`);
    continue;
  }

  // 3: a lookup when the guest names a booking.
  try {
    const res = await ask("Can you check my booking? The reference is 3f7c1a92-5b2e-4d81-9f30-6a1c4e88b7d2.");
    const called = res.toolCalls?.map((t) => t.function.name) ?? [];
    if (called.length > 0) ok("calls a lookup", called.join(", "));
    // Not fatal: prompt and model behaviour, not a broken connection.
    else console.log(`  \x1b[33mWARN\x1b[0m  answered without a lookup — ${res.content?.slice(0, 160)}`);
  } catch (err) {
    failures++;
    fail("tool-calling round-trip", err instanceof Error ? err.message.slice(0, 300) : String(err));
  }

  // 4: a hand-off when the guest asks for a person.
  try {
    const res = await ask("I don't want to talk to a bot. Please put me through to a person on your team.");
    const called = res.toolCalls?.map((t) => t.function.name) ?? [];
    if (called.includes("escalate_to_human")) ok("hands off to a person");
    else {
      failures++;
      fail("hand-off", `no escalate_to_human (${called.join(", ") || res.content?.slice(0, 120)})`);
    }
  } catch (err) {
    failures++;
    fail("hand-off round-trip", err instanceof Error ? err.message.slice(0, 300) : String(err));
  }
}

// The forms a host turn asks for: a model that can't fill them in can't be Roy or his second reader.
console.log("\nRoy's forms\n");
await checkRoyModels(candidate ? models : env.hostModels, candidate ? models : env.hostCheckModels, () => failures++);

console.log(failures === 0 ? "\nAll models OK\n" : `\n${failures} check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
