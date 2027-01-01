import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Suppression } from "@openbookings/db/email-suppressions";
import { handleLettermintWebhook, toSuppression, type Delivery } from "./suppressions";

const SECRET = "whsec_test_only";

/** The example from Lettermint's docs (platform/webhooks/events). */
const data = {
  suppression_id: "1d74d4c9-8492-4f5f-ae3f-f6fd671399ea",
  type: "email",
  value: "suppressed@example.com",
  reason: "hard_bounce",
  applies_to: "all",
};

function request(payload: Record<string, unknown>, secret = SECRET, at = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify({ id: "6f9475b4", timestamp: "2026-07-29T08:15:30.000000Z", ...payload });
  const signature = createHmac("sha256", secret).update(`${at}.${body}`).digest("hex");
  return new Request("https://web.test/api/lettermint/webhook", {
    method: "POST",
    headers: { "x-lettermint-signature": `t=${at},v1=${signature}`, "x-lettermint-delivery": String(at) },
    body,
  });
}

async function send(req: Request, { secret = SECRET as string | undefined, fail = false } = {}) {
  const added: Suppression[] = [];
  const removed: string[] = [];
  const reported: unknown[] = [];
  const deliveries: Delivery[] = [];
  const res = await handleLettermintWebhook(req, {
    secret,
    add: async (s) => {
      if (fail) throw new Error("database is down");
      added.push(s);
    },
    remove: async (id) => void removed.push(id),
    delivery: async (d) => void deliveries.push(d),
    report: (error) => reported.push(error),
  });
  return { status: res.status, added, removed, deliveries, reported };
}

describe("Lettermint webhook", () => {
  test("a new block is stored, a lifted one removed", async () => {
    expect(await send(request({ event: "suppression.added", data }))).toMatchObject({
      status: 200,
      added: [{ id: data.suppression_id, type: "email", value: "suppressed@example.com", reason: "hard_bounce" }],
      removed: [],
    });
    expect(await send(request({ event: "suppression.removed", data }))).toMatchObject({
      status: 200,
      added: [],
      removed: [data.suppression_id],
    });
  });

  test("what happened to an email is passed on, with the notice it belongs to", async () => {
    const message = { message_id: "m-1", recipient: "guest@example.com", metadata: { legal_notice: "n-1" } };
    const outcome = async (event: string, over: Record<string, unknown> = {}) => (await send(request({ event, data: { ...message, ...over } }))).deliveries;
    expect(await outcome("message.delivered")).toEqual([{ noticeId: "n-1", messageId: "m-1", outcome: "delivered" }]);
    for (const event of ["message.hard_bounced", "message.failed", "message.policy_rejected", "message.suppressed"]) {
      expect(await outcome(event)).toEqual([{ noticeId: "n-1", messageId: "m-1", outcome: "failed" }]);
    }
    // Lettermint may have deleted the email before a late bounce: then there is no metadata.
    for (const metadata of [undefined, null, {}, []]) expect(await outcome("message.hard_bounced", { metadata })).toEqual([{ noticeId: undefined, messageId: "m-1", outcome: "failed" }]);
    for (const event of ["message.opened", "message.soft_bounced", "message.sent"]) expect(await outcome(event)).toEqual([]);
  });

  test("a wrong signature, an old one and none at all are refused", async () => {
    const payload = { event: "suppression.added", data };
    const unsigned = new Request("https://web.test", { method: "POST", body: JSON.stringify(payload) });
    const old = Math.floor(Date.now() / 1000) - 3600;
    for (const req of [request(payload, "whsec_other"), request(payload, SECRET, old), unsigned]) {
      expect(await send(req)).toMatchObject({ status: 400, added: [], reported: [] });
    }
  });

  test("test deliveries and other events change nothing", async () => {
    for (const payload of [
      { event: "suppression.added", test: true, data },
      { event: "webhook.test", test: true, data: { message: "This is a test webhook delivery" } },
      { event: "message.delivered", data: { message_id: "m1" } },
    ]) {
      expect(await send(request(payload))).toMatchObject({ status: 200, added: [], removed: [], reported: [] });
    }
  });

  test("a failed write and a missing secret are reported, and answered so Lettermint tries again", async () => {
    const failed = await send(request({ event: "suppression.added", data }), { fail: true });
    expect(failed.status).toBe(500);
    expect(failed.reported).toHaveLength(1);
    const res = await handleLettermintWebhook(request({ event: "suppression.added", data }), {
      secret: undefined,
      add: async () => {},
      remove: async () => {},
      delivery: async () => {},
      report: () => {},
    });
    expect(res.status).toBe(500);
  });
});

test("blocks for marketing mail only are not ours", () => {
  expect(toSuppression("s1", { ...data, applies_to: "broadcast" })).toBeNull();
  expect(toSuppression("s1", { ...data, type: "something-new" })).toBeNull();
});
