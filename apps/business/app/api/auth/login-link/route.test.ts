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
mock.module("@openbookings/db", () => ({ queryOne: async () => null }));
mock.module("@openbookings/analytics/server", () => ({
  getPostHogClient: () => {
    analyticsCalls.push("getPostHogClient");
    return {
      capture: () => analyticsCalls.push("capture"),
      shutdown: async () => {},
    };
  },
}));

const { POST } = await import("./route");

function post(email: string, ip: string) {
  return POST(
    new NextRequest("http://localhost/api/auth/login-link", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify({ email }),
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
