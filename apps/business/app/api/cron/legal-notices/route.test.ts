import { beforeEach, expect, test } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

let result = { sent: 2, failed: 0, waiting: 0 };
let runs = 0;
await mockModules(import.meta.dir, {
  "@openbookings/legal/admin": () => ({
    sendNotices: async () => {
      runs++;
      return result;
    },
  }),
});
const { POST } = await import("./route");
const cron = (secret = "test-cron-secret") => new Request("http://localhost/api/cron/legal-notices", { method: "POST", headers: { authorization: `Bearer ${secret}` } });

beforeEach(() => {
  process.env.CRON_SECRET = "test-cron-secret";
  runs = 0;
});

test("sends what is queued", async () => {
  const response = await POST(cron());
  expect([response.status, await response.json()]).toEqual([200, { ok: true, sent: 2, failed: 0, waiting: 0 }]);
});

test("a notice that will not be tried again fails the run, so the scheduler shows it", async () => {
  result = { sent: 0, failed: 1, waiting: 0 };
  expect((await POST(cron())).status).toBe(500);
});

test("requires the cron secret", async () => {
  expect((await POST(cron("wrong"))).status).toBe(401);
  expect(runs).toBe(0);
});
