import { describe, expect, it, mock } from "bun:test";
import { NextRequest } from "next/server";

const sentTo: string[] = [];
const analyticsCalls: string[] = [];

mock.module("@/lib/auth", () => ({
  auth: {
    api: {
      signInMagicLink: async ({ body }: { body: { email: string } }) => {
        sentTo.push(body.email);
      },
    },
  },
}));
mock.module("@openbookings/db", () => ({ query: async () => [], queryOne: async () => null }));
mock.module("@openbookings/db/email-suppressions", () => ({
  suppressedEmails: async (emails: string[]) => {
    if (emails[0]?.startsWith("db-down")) throw new Error("database is down");
    return new Set(emails.filter((e) => e.startsWith("bounced")));
  },
}));
mock.module("@openbookings/analytics/server", () => ({
  getPostHogClient: () => {
    analyticsCalls.push("getPostHogClient");
    return {
      capture: () => analyticsCalls.push("capture"),
      shutdown: async () => {},
    };
  },
}));

// example.test doesn't exist, and tests ask no DNS server.
mock.module("@openbookings/mailing/email-domain", () => ({
  emailDomainAcceptsMail: async (email: string) => !email.endsWith(".con"),
}));

let allowed = true;
const checked: { token: unknown; ip: string | null; app: string }[] = [];
mock.module("@openbookings/turnstile/login", () => ({
  allowLogin: async (token: unknown, ip: string | null, app: string) => {
    checked.push({ token, ip, app });
    return allowed;
  },
}));

const { POST } = await import("./route");

function post(email: string, ip: string, turnstileToken?: string) {
  return POST(
    new NextRequest("http://localhost/api/auth/login-link", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify({ email, turnstileToken }),
    }),
  );
}

describe("login-link rate limits", () => {
  it("requests refused by the IP limit do not use up another address's link budget", async () => {
    const busyIp = "198.51.100.7";
    for (let i = 0; i < 5; i++) {
      expect((await post(`other+${i}@example.test`, busyIp)).status).toBe(200);
    }
    for (let i = 0; i < 3; i++) {
      const refused = await post("target@example.test", busyIp);
      expect(refused.status).toBe(429);
      // The card picks its words from the code (lib/auth/auth-errors.ts).
      expect((await refused.json()).code).toBe("rate_limited");
    }

    const res = await post("target@example.test", "203.0.113.50");
    expect(res.status).toBe(200);
    expect(sentTo).toContain("target@example.test");
  });
});

describe("login-link analytics", () => {
  it("sends nothing to PostHog from the server: the email is not shared without consent", async () => {
    const res = await post("consent-check@example.test", "192.0.2.77");
    expect(res.status).toBe(200);
    expect(sentTo).toContain("consent-check@example.test");
    expect(analyticsCalls).toEqual([]);
  });
});

describe("login-link email domain", () => {
  it("sends nothing to a domain that can't receive email, and says so", async () => {
    const res = await post("jan@gmail.con", "192.0.2.91");
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("undeliverable_email");
    expect(sentTo).not.toContain("jan@gmail.con");
  });
});

describe("login-link blocked addresses", () => {
  it("sends nothing to an address our provider won't deliver to, and says so", async () => {
    const res = await post("bounced@example.test", "192.0.2.92");
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("blocked_email");
    expect(sentTo).not.toContain("bounced@example.test");
  });

  it("sends when it can't tell", async () => {
    expect((await post("db-down@example.test", "192.0.2.93")).status).toBe(200);
    expect(sentTo).toContain("db-down@example.test");
  });
});

describe("login-link bot check", () => {
  it("checks the token with the visitor's IP, and sends no email when refused", async () => {
    allowed = false;
    try {
      const res = await post("bot-check@example.test", "192.0.2.90", "token");
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("bot_check");
      expect(checked.at(-1)).toEqual({ token: "token", ip: "192.0.2.90", app: "business" });
      expect(sentTo).not.toContain("bot-check@example.test");
    } finally {
      allowed = true;
    }
  });
});
