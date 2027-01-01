import { afterAll, beforeAll, expect, test } from "bun:test";
import { describeWithDb } from "@openbookings/db/testing";
import { POST } from "./route";

describeWithDb("POST /api/cron/rules-check", () => {
  const secret = process.env.CRON_SECRET;
  beforeAll(() => {
    process.env.CRON_SECRET = "test-secret";
  });
  afterAll(() => {
    if (secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = secret;
  });
  const run = (token?: string) =>
    POST(new Request("http://web.test/api/cron/rules-check", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {} }));

  test("only for the scheduler", async () => {
    expect((await run()).status).toBe(401);
    expect((await run("wrong")).status).toBe(401);
  });

  test("answers what it checked", async () => {
    const response = await run("test-secret");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: expect.any(Number), differences: expect.any(Number), compared: 0 });
  });
});
