/**
 * Runs the host behaviour set (src/evals/behaviour-set.ts) against the live
 * model and grades each answer.
 *
 *   bun run eval:live                    every question five times (answers vary)
 *   bun run eval:live --repeat 1         every question once
 *   bun run eval:live --only ai-nl,ai-de some questions, once
 *   bun run eval:live --kept-apart       the questions kept apart, only at the end of a piece of work
 *   bun run eval:live --out report.json  also write every answer to a file
 *   bun run eval:live --model scaleway:llama-3.3-70b-instruct   one model, in AI_MODELS or not
 *
 * Runs the first model in AI_MODELS unless --model names one; run every model
 * before it goes into AI_MODELS. Needs that provider's key. The booking and payment lookups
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
import { readToolSchemas } from "../src/host/room/reading";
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
const modelArg = arg("model");
const model = modelArg ? loadModelList(modelArg)[0]! : env.models[0]!;

console.log(`\nHost behaviour eval: ${cases.length} cases × ${repeat}, model ${model.ref}\n`);

const read = modelChat(model.model, { toolSchemas: readToolSchemas }, { mustCall: true });

type Row = { id: string; category: string; run: number; kind: string; text: string; tools: string[]; score: Score; failures: string[]; room: string[] };
const rows: Row[] = [];

for (const c of cases) {
  for (let run = 1; run <= repeat; run++) {
    let row: Row;
    try {
      const outcome = await runCase(c, { read, write: modelChat(model.model, evalProfile(knowledge, c)) }, knowledge);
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
      };
    } catch (err) {
      row = { id: c.id, category: c.category, run, kind: "error", text: String(err), tools: [], score: "wrong", failures: [`error: ${err}`], room: [] };
    }
    rows.push(row);
    const mark = { right: "\x1b[32mRIGHT\x1b[0m", needless_handoff: "\x1b[33mHANDED OFF\x1b[0m", wrong: "\x1b[31mWRONG\x1b[0m" }[row.score];
    console.log(`${mark}  ${c.id}${repeat > 1 ? ` #${run}` : ""}  [${row.kind}${row.tools.length ? `; ${row.tools.join(", ")}` : ""}]`);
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
console.log(`  rooms right: ${rows.filter((r) => r.room.length === 0).length}/${rows.length}\n`);

if (out) {
  writeFileSync(out, JSON.stringify({ model: model.ref, at: new Date().toISOString(), rows }, null, 2));
  console.log(`Answers written to ${out}`);
}
process.exit(count(rows, "right") < rows.length ? 1 : 0);
