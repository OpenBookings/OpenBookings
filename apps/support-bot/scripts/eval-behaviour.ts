/**
 * Runs the host behaviour set (src/evals/behaviour-set.ts) against the live
 * model and grades each answer.
 *
 *   bun run eval:live                    every question five times (answers vary)
 *   bun run eval:live --repeat 1         every question once
 *   bun run eval:live --only ai-nl,ai-de some questions, once
 *   bun run eval:live --kept-apart       the questions kept apart, only at the end of a piece of work
 *   bun run eval:live --out report.json  also write every answer to a file
 *   bun run eval:live --model scaleway:llama-3.3-70b-instruct        Roy on this model
 *   bun run eval:live --check-model scaleway:llama-3.3-70b-instruct  the second reader on this model
 *
 * Roy runs on the first model in AI_HOST_MODELS and the second reader on the first
 * in AI_HOST_CHECK_MODELS (both fall back to AI_MODELS), unless an argument names
 * one; run every model before it goes into a list. Needs that provider's key. The booking and payment lookups
 * are fakes; docs search is the real one over this checkout. Nothing touches
 * the database, Stripe or Chatwoot. Each run is scored right, needless hand-off
 * or wrong (scoreRun).
 *
 * Exits 1 when a run isn't right. Read the printed answers too: the checks catch
 * clear failures, not a vague answer.
 */
import { writeFileSync } from "node:fs";
import { loadModelList } from "@openbookings/ai";
import { modelChat } from "../src/agent/loop";
import { env } from "../src/env";
import { describeOutcome, evalProfile, gradeCase, gradeRoom, runCase, scoreRun, type Score } from "../src/evals/behaviour";
import { HOST_BEHAVIOUR_SET } from "../src/evals/behaviour-set";
import { ROY_CALL_LIMITS } from "../src/host/room/answer";
import { readToolSchemas } from "../src/host/room/reading";
import { CHECK_THINKING, checkToolSchemas } from "../src/host/room/second-reader";
import { KEPT_APART } from "../src/evals/kept-apart";
import { loadKnowledge } from "../src/knowledge/sources";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const only = arg("only")?.split(",");
const repeat = Math.max(1, Number(arg("repeat") ?? (only ? 1 : 5)));
const out = arg("out");
const set = process.argv.includes("--kept-apart") ? KEPT_APART : HOST_BEHAVIOUR_SET;
const cases = only ? set.filter((c) => only.includes(c.id)) : set;
// The live sites' links, whatever .env.local says: a model may "correct" http://…localhost, which then fails as a made-up link.
const knowledge = loadKnowledge({
  docs: "https://docs.openbookings.co",
  web: "https://openbookings.co",
  business: "https://business.openbookings.co",
}).host;
const named = (name: string) => {
  const ref = arg(name);
  return ref ? loadModelList(ref)[0]! : undefined;
};
const model = named("model") ?? env.hostModels[0]!;
const checker = named("check-model") ?? env.hostCheckModels[0]!;

console.log(`\nHost behaviour eval: ${cases.length} cases × ${repeat}, Roy on ${model.ref}, second reader on ${checker.ref}\n`);

// The time limit of a live turn, so the scores and times are the ones hosts get.
const limits = ROY_CALL_LIMITS;
const read = modelChat(model.model, { toolSchemas: readToolSchemas }, { mustCall: true, limits });
const check = modelChat(checker.model, { toolSchemas: checkToolSchemas }, { mustCall: true, limits, thinking: CHECK_THINKING });

type Row = { id: string; category: string; run: number; kind: string; text: string; tools: string[]; score: Score; failures: string[]; room: string[]; rejectedBy: string[]; ms: number; tokens: number };
const rows: Row[] = [];

for (const c of cases) {
  for (let run = 1; run <= repeat; run++) {
    let row: Row;
    const started = performance.now();
    try {
      const outcome = await runCase(c, { read, check, write: modelChat(model.model, evalProfile(knowledge, c), { limits }) }, knowledge);
      row = {
        id: c.id,
        category: c.category,
        run,
        kind: outcome.kind,
        text: describeOutcome(outcome),
        tools: outcome.toolLog.map((t) => t.name),
        score: scoreRun(c, outcome),
        failures: gradeCase(c, outcome),
        room: gradeRoom(c, outcome.room),
        rejectedBy: outcome.rejectedBy,
        ms: performance.now() - started,
        tokens: outcome.usage.promptTokens + outcome.usage.completionTokens,
      };
    } catch (err) {
      row = { id: c.id, category: c.category, run, kind: "error", text: String(err), tools: [], score: "wrong", failures: [`error: ${err}`], room: [], rejectedBy: [], ms: performance.now() - started, tokens: 0 };
    }
    rows.push(row);
    const mark = { right: "\x1b[32mRIGHT\x1b[0m", needless_handoff: "\x1b[33mHANDED OFF\x1b[0m", wrong: "\x1b[31mWRONG\x1b[0m" }[row.score];
    console.log(`${mark}  ${c.id}${repeat > 1 ? ` #${run}` : ""}  [${row.kind}${row.tools.length ? `; ${row.tools.join(", ")}` : ""}]`);
    if (row.rejectedBy.length > 0) console.log(`        sent back: ${row.rejectedBy.join(", ")}`);
    for (const f of row.room) console.log(`        room: ${f}`);
    for (const f of row.failures) console.log(`        ✗ ${f}`);
    console.log(`        ${row.text.replace(/\s+/g, " ").slice(0, 240)}`);
  }
}

const count = (rs: Row[], score: Score) => rs.filter((r) => r.score === score).length;
const line = (name: string, rs: Row[]) =>
  `  ${name.padEnd(14)} ${count(rs, "right")}/${rs.length} right, ${count(rs, "needless_handoff")} needless hand-off, ${count(rs, "wrong")} wrong`;
console.log("\nBy category:");
for (const [category, rs] of Map.groupBy(rows, (r) => r.category)) console.log(line(category, rs));
console.log(`\n${line("all", rows)}`);
console.log(`  rooms right: ${rows.filter((r) => r.room.length === 0).length}/${rows.length}`);
const times = rows.map((r) => r.ms).sort((a, b) => a - b);
console.log(`  time: ${(times[Math.ceil(times.length * 0.95) - 1]! / 1000).toFixed(1)} s for 95% of turns`);
console.log(`  tokens per message: ${Math.round(rows.reduce((s, r) => s + r.tokens, 0) / rows.length)}\n`);

if (out) {
  writeFileSync(out, JSON.stringify({ model: model.ref, checkModel: checker.ref, at: new Date().toISOString(), rows }, null, 2));
  console.log(`Answers written to ${out}`);
}
process.exit(count(rows, "right") < rows.length ? 1 : 0);
