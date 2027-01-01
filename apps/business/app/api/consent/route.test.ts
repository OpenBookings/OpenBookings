import { describe, expect, test } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

const HOST = "business.openbookings.co";
const inserted: { userId: string | null; eventType: string }[] = [];

// A session the passkey gate stops at "confirm": getServerSession() is null
// for it, getSessionForGate() is not.
const gated = { user: { id: "host-gated" }, session: { id: "s-1" } };

await mockModules(
  import.meta.dir,
  {
    "@/lib/auth": () => ({
      auth: { api: { getSession: async () => gated } },
      getServerSession: async () => null,
      getSessionForGate: async () => gated,
    }),
    "@openbookings/db": () => ({
      getPool: () => ({}),
      insertConsentEvent: async (row: { userId: string | null; eventType: string }) => {
        inserted.push({ userId: row.userId, eventType: row.eventType });
        return { expiresAt: "2027-01-01T00:00:00.000Z" };
      },
    }),
  },
  ["@/lib/auth"],
);

const { POST } = await import("./route");

function post(body: unknown) {
  return new Request(`https://${HOST}/api/consent`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: `https://${HOST}`, host: HOST },
    body: JSON.stringify(body),
  });
}

describe("POST /api/consent (business)", () => {
  test("a session the passkey gate stops can still link its consent", async () => {
    const res = await POST(
      post({
        consentId: "3f2b8c1e-5d4a-4b7e-9c1a-2f6d8e0b1a34",
        eventType: "linked",
        categories: { analytics: true },
        bannerVersion: "1.1+privacy@2026-10-02/en",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
      }),
    );
    expect(res.status).toBe(200);
    expect(inserted).toEqual([{ userId: "host-gated", eventType: "linked" }]);
  });
});
