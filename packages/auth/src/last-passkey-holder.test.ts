import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { magicLink, organization } from "better-auth/plugins";
import { createAuthMiddleware } from "better-auth/api";
import { memoryAdapter } from "better-auth/adapters/memory";
import { passkey } from "@better-auth/passkey";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { refuseRemovingLastPasskeyHolder } from "./last-passkey-holder";

/** Against the real Better Auth dispatch: only the server's answer is a control. */

const BASE = "http://localhost:3000";
type Row = Record<string, unknown>;
type Db = Record<string, Row[]>;

const isHolder = (role: unknown) => String(role).split(",").some((r) => r === "owner" || r === "admin");

async function world(opts: { orgId?: string } = {}) {
  const orgId = opts.orgId ?? "org-1";
  const db: Db = {
    user: [], session: [], account: [], verification: [], passkey: [],
    organization: [], member: [], invitation: [],
  };
  let magic = "";
  const hasPasskey = (userId: unknown) => db.passkey.some((p) => p.userId === userId);
  const othersWithPasskey = (org: string, excluding: string) =>
    db.member.filter(
      (m) => m.organizationId === org && m.userId !== excluding && isHolder(m.role) && hasPasskey(m.userId),
    ).length;

  const auth = betterAuth({
    baseURL: BASE,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    rateLimit: { enabled: false },
    user: { deleteUser: { enabled: true } },
    hooks: {
      before: createAuthMiddleware(async (ctx) =>
        refuseRemovingLastPasskeyHolder(
          ctx,
          async (org, excluding) => othersWithPasskey(org, excluding),
          {
            findMember: async (org, ref) => {
              const m = db.member.find((row) => {
                if (row.organizationId !== org) return false;
                const u = db.user.find((x) => x.id === row.userId);
                return row.id === ref || u?.email === ref;
              });
              return m ? { userId: m.userId as string, role: m.role as string, hasPasskey: hasPasskey(m.userId) } : null;
            },
            holderOrganizations: async (userId) =>
              db.member
                .filter((m) => m.userId === userId && isHolder(m.role) && hasPasskey(userId))
                .map((m) => m.organizationId as string),
          },
        ),
      ),
    },
    plugins: [
      magicLink({ sendMagicLink: async ({ url }) => void (magic = url) }),
      passkey({ rpID: "localhost", rpName: "t", origin: BASE }),
      organization({ allowUserToCreateOrganization: false }),
    ],
  });

  async function signIn(email: string) {
    await auth.handler(
      new Request(`${BASE}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: { origin: BASE, "content-type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    );
    const res = await auth.handler(new Request(magic, { redirect: "manual" }));
    return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }

  const cookie = await signIn("me@example.com");
  const me = db.user.find((u) => u.email === "me@example.com")!.id as string;
  db.organization.push({ id: orgId, name: "Hotel", slug: orgId, createdAt: new Date() });

  let n = 0;
  const addMember = (email: string, role: string, withPasskey: boolean, org = orgId) => {
    let user = db.user.find((u) => u.email === email);
    if (!user) {
      user = { id: `u-${email}`, email, name: email, emailVerified: true, createdAt: new Date(), updatedAt: new Date() };
      db.user.push(user);
    }
    const id = `m-${++n}`;
    db.member.push({ id, organizationId: org, userId: user.id, role, createdAt: new Date() });
    if (withPasskey && !hasPasskey(user.id)) {
      db.passkey.push({
        id: `pk-${user.id}`, userId: user.id, name: "k", publicKey: "k", credentialID: `c-${user.id}`,
        counter: 0, deviceType: "singleDevice", backedUp: false, createdAt: new Date(),
      });
    }
    return id;
  };
  const meMember = db.user.find((u) => u.id === me) && addMember("me@example.com", "owner", true);

  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { cookie, origin: BASE, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  return { db, post, addMember, meMember, orgId, me };
}

async function code(res: Response) {
  return ((await res.json()) as { code?: string }).code;
}

describe("removing the last passkey holder", () => {
  test("remove-member of the only owner/GM with a passkey is refused", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", true);
    // me (owner) has a passkey too, so remove me instead: only `gm` holds one besides.
    w.db.passkey = w.db.passkey.filter((p) => p.userId !== w.me);
    const res = await w.post("/organization/remove-member", { memberIdOrEmail: target, organizationId: w.orgId });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("LAST_PASSKEY_HOLDER");
    expect(w.db.member.some((m) => m.id === target)).toBe(true);
  });

  test("remove-member falls back to the session's active organisation", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", true);
    w.db.passkey = w.db.passkey.filter((p) => p.userId !== w.me);
    w.db.session[0].activeOrganizationId = w.orgId;
    const res = await w.post("/organization/remove-member", { memberIdOrEmail: "gm@example.com" });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("LAST_PASSKEY_HOLDER");
    expect(w.db.member.some((m) => m.id === target)).toBe(true);
  });

  test("remove-member succeeds while a second owner has a passkey", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", true);
    const res = await w.post("/organization/remove-member", { memberIdOrEmail: target, organizationId: w.orgId });
    expect(res.status).toBe(200);
    expect(w.db.member.some((m) => m.id === target)).toBe(false);
  });

  test("remove-member of a member without a passkey is not this rule's business", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", false);
    const res = await w.post("/organization/remove-member", { memberIdOrEmail: target, organizationId: w.orgId });
    expect(res.status).toBe(200);
  });

  test("update-member-role from owner/admin to a plain role is refused", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", true);
    w.db.passkey = w.db.passkey.filter((p) => p.userId !== w.me);
    const res = await w.post("/organization/update-member-role", {
      memberId: target, role: "member", organizationId: w.orgId,
    });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("LAST_PASSKEY_HOLDER");
    expect(w.db.member.find((m) => m.id === target)!.role).toBe("admin");
  });

  test("update-member-role between owner and admin is fine", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", true);
    w.db.passkey = w.db.passkey.filter((p) => p.userId !== w.me);
    const res = await w.post("/organization/update-member-role", {
      memberId: target, role: ["owner"], organizationId: w.orgId,
    });
    expect(res.status).toBe(200);
  });

  test("update-member-role to a plain role succeeds while a second holder has a passkey", async () => {
    const w = await world();
    const target = w.addMember("gm@example.com", "admin", true);
    const res = await w.post("/organization/update-member-role", {
      memberId: target, role: "member", organizationId: w.orgId,
    });
    expect(res.status).toBe(200);
    expect(w.db.member.find((m) => m.id === target)!.role).toBe("member");
  });

  test("delete-user by the last holder is refused, and the user stays", async () => {
    const w = await world();
    const res = await w.post("/delete-user", {});
    expect(res.status).toBe(409);
    expect(await code(res)).toBe("LAST_PASSKEY_HOLDER");
    expect(w.db.user.some((u) => u.id === w.me)).toBe(true);
  });

  test("delete-user succeeds while a second owner has a passkey", async () => {
    const w = await world();
    w.addMember("gm@example.com", "admin", true);
    const res = await w.post("/delete-user", {});
    expect(res.status).toBe(200);
    expect(w.db.user.some((u) => u.id === w.me)).toBe(false);
  });

  test("the demo organisation is never guarded", async () => {
    const w = await world({ orgId: DEMO_ORG_ID });
    const target = w.addMember("gm@example.com", "admin", true);
    w.db.passkey = w.db.passkey.filter((p) => p.userId !== w.me);
    const res = await w.post("/organization/remove-member", { memberIdOrEmail: target, organizationId: DEMO_ORG_ID });
    expect(res.status).toBe(200);
  });

  test("delete-user skips the demo organisation", async () => {
    const w = await world({ orgId: DEMO_ORG_ID });
    const res = await w.post("/delete-user", {});
    expect(res.status).toBe(200);
  });
});
