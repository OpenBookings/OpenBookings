/**
 * The conversation's model (lastSupportBotModelRef) is the newest turn's
 * model_ref, skipping turns that called no model.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { FINISH_TURN_SQL, LAST_MODEL_REF_SQL, TURN_ANSWERS_SQL } from "./support-bot-turns";
import { applyPendingMigrations, connectionString, describeWithDb } from "./testing/db-harness";

describeWithDb("support bot turns: the conversation's model", () => {
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const turn = (eventId: string, conversationId: number, minutesAgo: number, modelRef: string | null) =>
    db.query(
      `INSERT INTO support_bot_turns (event_id, conversation_id, audience, received_at, model_ref)
       VALUES ($1, $2, 'guest', now() - make_interval(mins => $3), $4)`,
      [eventId, conversationId, minutesAgo, modelRef],
    );
  const modelOf = async (conversationId: number) =>
    ((await db.query(LAST_MODEL_REF_SQL, [conversationId])).rows[0]?.model_ref as string | undefined) ?? null;

  test("the newest turn that called a model decides", async () => {
    await turn("t:1", 990001, 30, "mistral:mistral-small-2603");
    await turn("t:2", 990001, 20, "scaleway:llama-3.3-70b-instruct");
    // Handed off before any model call (rate limit, budget): no model_ref.
    await turn("t:3", 990001, 10, null);
    await turn("t:4", 990002, 5, "mistral:mistral-small-2603");
    expect(await modelOf(990001)).toBe("scaleway:llama-3.3-70b-instruct");
  });

  test("closing a turn keeps the tools, kinds of question and checks, in order", async () => {
    await turn("t:9", 990004, 1, null);
    await db.query(FINISH_TURN_SQL, ["t:9", "reply", 3, 100, 10, 2, 900, 0, null, null, 1, 0, null, ["get_booking", "search_help"], ["booking_money"], 2, ["number", "skipped"]]);
    const { rows } = await db.query("SELECT outcome, tools_used, question_kinds, reply_tries, rejected_checks FROM support_bot_turns WHERE event_id = 't:9'");
    expect(rows[0]).toEqual({ outcome: "reply", tools_used: ["get_booking", "search_help"], question_kinds: ["booking_money"], reply_tries: 2, rejected_checks: ["number", "skipped"] });
  });

  test("a turn can end because a newer message answers it", async () => {
    await turn("t:10", 990005, 1, null);
    await db.query(FINISH_TURN_SQL, ["t:10", "superseded", 0, 0, 0, 0, 10, 0, null, null, 0, 0, null, [], [], 0, []]);
    expect((await db.query("SELECT outcome FROM support_bot_turns WHERE event_id = 't:10'")).rows).toEqual([{ outcome: "superseded" }]);
  });

  test("a turn answers while it runs and once it replied, not when it was refused or got stuck", async () => {
    const answers = async (...ids: string[]) => (await db.query(TURN_ANSWERS_SQL, [ids])).rows.length > 0;
    const close = (id: string, outcome: string) => db.query(FINISH_TURN_SQL, [id, outcome, 0, 0, 0, 0, 10, 0, null, null, 0, 0, null, [], [], 0, []]);
    for (const [id, minutesAgo] of [["t:11", 1], ["t:12", 1], ["t:13", 1], ["t:14", 11]] as const) await turn(id, 990006, minutesAgo, null);
    await close("t:12", "reply");
    await close("t:13", "rate_limited");
    expect([await answers("t:11"), await answers("t:12"), await answers("t:13"), await answers("t:14"), await answers("t:none")]).toEqual([true, true, false, false, false]);
    expect(await answers("t:13", "t:12")).toBe(true);
  });

  test("a new conversation has none", async () => {
    expect(await modelOf(990003)).toBeNull();
  });
});
