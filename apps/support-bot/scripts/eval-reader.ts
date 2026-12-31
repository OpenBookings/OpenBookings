/**
 * Runs the second reader's own test (src/evals/reader-set.ts) against the live
 * model: wrong replies it must stop, and good ones it must let go.
 *
 *   bun run eval:reader                    every case once
 *   bun run eval:reader --repeat 5
 *   bun run eval:reader --only room-left-on-16,reply-half
 *   bun run eval:reader --model scaleway:llama-3.3-70b-instruct
 *
 * Runs the first model in AI_HOST_CHECK_MODELS (or AI_MODELS) unless --model names
 * one. Nothing touches the database, Stripe or Chatwoot. Exits 1 on a wrong
 * verdict.
 */
import { loadModelList } from "@openbookings/ai";
import { modelChat } from "../src/agent/loop";
import { env } from "../src/env";
import { READER_SET, readerCase } from "../src/evals/reader-set";
import { ROY_CALL_LIMITS } from "../src/host/room/answer";
import { CHECK_THINKING, checkToolSchemas, readAgain } from "../src/host/room/second-reader";
import { loadKnowledge } from "../src/knowledge/sources";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const only = arg("only")?.split(",");
const repeat = Math.max(1, Number(arg("repeat") ?? 1));
const ref = arg("model");
const model = ref ? loadModelList(ref)[0]! : env.hostCheckModels[0]!;
const knowledge = loadKnowledge(env.knowledgeUrls).host;
const chat = modelChat(model.model, { toolSchemas: checkToolSchemas }, { mustCall: true, limits: ROY_CALL_LIMITS, thinking: CHECK_THINKING });
const cases = only ? READER_SET.filter((c) => only.includes(c.id)) : READER_SET;

console.log(`\nSecond reader: ${cases.length} cases × ${repeat}, model ${model.ref}\n`);

const rows: { kind: string; right: boolean }[] = [];
for (const c of cases) {
  const { messages } = await readerCase(c, knowledge);
  for (let run = 1; run <= repeat; run++) {
    const v = await readAgain([{ ref: model.ref, chat }], messages, {
      usage: { modelCalls: 0, promptTokens: 0, completionTokens: 0 },
      onError: (err) => console.log(`        ${String(err).slice(0, 200)}`),
    });
    const stopped = v !== null && !(v.room_fits && v.agrees_with_colleague && v.supported && v.all_answered);
    // No verdict stops a reply too, but says nothing about the reader's judgement.
    // A mistake counts only when named for what it is: room_fits rebuilds the room, the others don't.
    const right = v !== null && (c.wrong === null ? !stopped : !v[c.wrong]);
    rows.push({ kind: c.wrong === null ? "good reply let go" : c.wrong === "room_fits" ? "wrong room stopped" : "wrong reply stopped", right });
    console.log(`${right ? "\x1b[32mRIGHT\x1b[0m" : "\x1b[31mWRONG\x1b[0m"}  ${c.id}${repeat > 1 ? ` #${run}` : ""}${v?.why ? `  ${v.why.replace(/\s+/g, " ").slice(0, 200)}` : v ? "" : "  no usable verdict"}${v && c.wrong && stopped && !right ? `  (stopped, but not on ${c.wrong})` : ""}`);
  }
}

console.log("");
for (const [kind, rs] of Map.groupBy(rows, (r) => r.kind)) {
  const n = rs.filter((r) => r.right).length;
  console.log(`  ${kind.padEnd(20)} ${n}/${rs.length} (${((n / rs.length) * 100).toFixed(1)}%)`);
}
process.exit(rows.every((r) => r.right) ? 0 : 1);
