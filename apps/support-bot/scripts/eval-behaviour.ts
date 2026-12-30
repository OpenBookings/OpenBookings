/**
 * Runs the host behaviour set (src/evals/behaviour-set.ts) against the live
 * model and grades each answer.
 *
 *   bun run eval:live                    every case once
 *   bun run eval:live --repeat 3         every case three times (answers vary)
 *   bun run eval:live --only ai-nl,ai-de some cases
 *   bun run eval:live --out report.json  also write every answer to a file
 *   bun run eval:live --model scaleway:llama-3.3-70b-instruct   one model, in AI_MODELS or not
 *
 * Runs the first model in AI_MODELS unless --model names one; run every model
 * before it goes into AI_MODELS. Needs that provider's key. The booking and payment lookups
 * are fakes; docs search is the real one over this checkout. Nothing touches
 * the database, Stripe or Chatwoot. 35 cases, a few cents per run.
 *
 * Exits 1 when a case fails. Read the printed answers too: the checks catch
 * clear failures, not a vague answer.
 */
import { writeFileSync } from "node:fs";
import { loadModelList } from "@openbookings/ai";
import { modelChat } from "../src/agent/loop";
import { env } from "../src/env";
import { describeOutcome, evalProfile, gradeCase, runCase } from "../src/evals/behaviour";
import { HOST_BEHAVIOUR_SET } from "../src/evals/behaviour-set";
import { loadKnowledge } from "../src/knowledge/sources";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const repeat = Math.max(1, Number(arg("repeat") ?? 1));
const only = arg("only")?.split(",");
const out = arg("out");
const cases = only ? HOST_BEHAVIOUR_SET.filter((c) => only.includes(c.id)) : HOST_BEHAVIOUR_SET;
// The live sites' links, whatever .env.local says: a model may "correct" http://…localhost, which then fails as a made-up link.
const knowledge = loadKnowledge({
  docs: "https://docs.openbookings.co",
  web: "https://openbookings.co",
  business: "https://business.openbookings.co",
}).host;
const modelArg = arg("model");
const model = modelArg ? loadModelList(modelArg)[0]! : env.models[0]!;

console.log(`\nHost behaviour eval: ${cases.length} cases × ${repeat}, model ${model.ref}\n`);

type Row = { id: string; category: string; run: number; kind: string; text: string; tools: string[]; failures: string[] };
const rows: Row[] = [];

for (const c of cases) {
  for (let run = 1; run <= repeat; run++) {
    let row: Row;
    try {
      const outcome = await runCase(c, modelChat(model.model, evalProfile(knowledge, c)), knowledge);
      row = {
        id: c.id,
        category: c.category,
        run,
        kind: outcome.kind,
        text: describeOutcome(outcome),
        tools: outcome.toolLog.map((t) => t.name),
        failures: gradeCase(c, outcome),
      };
    } catch (err) {
      row = { id: c.id, category: c.category, run, kind: "error", text: String(err), tools: [], failures: [`error: ${err}`] };
    }
    rows.push(row);
    const mark = row.failures.length === 0 ? "\x1b[32mPASS\x1b[0m" : "\x1b[31mFAIL\x1b[0m";
    console.log(`${mark}  ${c.id}${repeat > 1 ? ` #${run}` : ""}  [${row.kind}${row.tools.length ? `; ${row.tools.join(", ")}` : ""}]`);
    for (const f of row.failures) console.log(`        ✗ ${f}`);
    console.log(`        ${row.text.replace(/\s+/g, " ").slice(0, 240)}`);
  }
}

const failed = rows.filter((r) => r.failures.length > 0);
const byCategory = new Map<string, { pass: number; total: number }>();
for (const r of rows) {
  const s = byCategory.get(r.category) ?? { pass: 0, total: 0 };
  s.total++;
  if (r.failures.length === 0) s.pass++;
  byCategory.set(r.category, s);
}
console.log("\nBy category:");
for (const [cat, s] of byCategory) console.log(`  ${cat.padEnd(14)} ${s.pass}/${s.total}`);
console.log(`\n${rows.length - failed.length}/${rows.length} passed\n`);

if (out) {
  writeFileSync(out, JSON.stringify({ model: model.ref, at: new Date().toISOString(), rows }, null, 2));
  console.log(`Answers written to ${out}`);
}
process.exit(failed.length > 0 ? 1 : 0);
