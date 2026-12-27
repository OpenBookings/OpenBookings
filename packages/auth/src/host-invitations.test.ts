import { expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { magicLink } from "better-auth/plugins";
import { createHostAuth } from "./host";

/**
 * The host app's own organization plugin over HTTP: a host can call
 * /organization/invite-member directly, past the Team page's action, so the
 * address is checked where both end up.
 */
const BASE = "http://localhost:3000";

test("an invitation to an address that can't receive email is refused, and no email goes out", async () => {
  const invited: string[] = [];
  const host = createHostAuth({
    baseURL: BASE,
    secret: "x".repeat(40),
    databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
    cookiePrefix: "ob-host",
    sendMagicLink: async () => {},
    sendInvitationEmail: async ({ email }) => void invited.push(email),
    acceptsMail: async (email) => !email.endsWith(".con"),
  });
  const db: Record<string, Record<string, unknown>[]> = {
    user: [], session: [], account: [], verification: [], organization: [], member: [], invitation: [],
  };
  let magic = "";
  const auth = betterAuth({
    baseURL: BASE,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    rateLimit: { enabled: false },
    plugins: [magicLink({ sendMagicLink: async ({ url }) => void (magic = url) }), host.options.plugins!.find((p) => p.id === "organization")!],
  });
  let cookie = "";
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { cookie, origin: BASE, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  await post("/sign-in/magic-link", { email: "owner@example.test" });
  const signedIn = await auth.handler(new Request(magic, { redirect: "manual" }));
  cookie = signedIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  db.organization!.push({ id: "org-1", name: "Hotel", slug: "hotel", createdAt: new Date() });
  db.member!.push({ id: "m-1", organizationId: "org-1", userId: db.user![0]!.id, role: "owner", createdAt: new Date() });

  const refused = await post("/organization/invite-member", { email: "new@gmail.con", role: "manager", organizationId: "org-1" });
  expect(refused.status).toBe(422);
  expect(((await refused.json()) as { code?: string }).code).toBe("UNDELIVERABLE_EMAIL");
  expect(db.invitation).toHaveLength(0);

  const sent = await post("/organization/invite-member", { email: "new@example.test", role: "manager", organizationId: "org-1" });
  expect(sent.status).toBe(200);
  expect(invited).toEqual(["new@example.test"]);
});
