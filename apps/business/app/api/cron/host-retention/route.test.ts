import { beforeEach, describe, expect, test } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

let purges = 0;
let draftsFailed = 0;

await mockModules(import.meta.dir, {
  "@openbookings/db": () => ({
    purgeHostAccountData: async () => {
      purges += 1;
      return { sessions: 3, invitations: 2, securityLog: 1, enquiryNotes: 4, priceChanges: 5 };
    },
    getSystemPool: () => ({}),
  }),
  "@openbookings/legal/admin": () => ({ clearNoticeAddresses: async () => 6 }),
  "@/lib/support/server/drafts": () => ({
    closeStaleSupportDrafts: async () => ({ closed: 2, failed: draftsFailed }),
  }),
});

const { POST } = await import("./route");

const cron = (headers: Record<string, string> = { authorization: "Bearer test-cron-secret" }) =>
  new Request("http://localhost/api/cron/host-retention", { method: "POST", headers });

describe("host retention", () => {
  beforeEach(() => {
    purges = 0;
    draftsFailed = 0;
    process.env.CRON_SECRET = "test-cron-secret";
  });

  test("purges expired sessions, old invitations and the old security log, and closes unsent support drafts", async () => {
    const res = await POST(cron());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      deleted: { sessions: 3, invitations: 2, securityLog: 1, enquiryNotes: 4, priceChanges: 5, legalNoticeAddresses: 6, supportDrafts: 2 },
      supportDraftsFailed: 0,
    });
    expect(purges).toBe(1);
  });

  test("a draft Chatwoot wouldn't close fails the run, so the scheduler shows it", async () => {
    draftsFailed = 1;
    const res = await POST(cron());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, supportDraftsFailed: 1 });
    expect(purges).toBe(1);
  });

  test("requires the cron secret", async () => {
    expect((await POST(cron({}))).status).toBe(401);
    expect((await POST(cron({ authorization: "Bearer wrong" }))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await POST(cron())).status).toBe(401);
    expect(purges).toBe(0);
  });
});
