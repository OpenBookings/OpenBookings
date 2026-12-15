import { beforeEach, afterEach, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import type { ServerEvent } from "@openbookings/analytics/server";
import { clickRedirectConfig, trackingConfig, type TrackingConfig } from "./config";
import { LOOKUP_TIMEOUT_MS, isConsented, trackMail } from "./track";
import { openToken } from "./token";

const key = Buffer.alloc(32, 7);
const fullEnv = {
  EMAIL_TRACKING_ENABLED: "true",
  EMAIL_TRACKING_SECRET: key.toString("base64"),
  NEXT_PUBLIC_POSTHOG_KEY: "phc_x",
  NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
  NEXT_PUBLIC_WEB_URL: "https://openbookings.co",
  NEXT_PUBLIC_BUSINESS_URL: "https://business.openbookings.co",
};

describe("trackingConfig", () => {
  it("builds from an env without a consent version", () => {
    expect(trackingConfig(fullEnv, false)).not.toBeNull();
  });

  it("builds a config from a full env", () => {
    const c = trackingConfig(fullEnv, false);
    expect(c?.key.equals(key)).toBe(true);
    expect(c?.baseUrl).toBe("https://openbookings.co");
    expect(c?.ownHosts).toEqual(["openbookings.co", "business.openbookings.co"]);
  });

  it("uses host incl. port for local dev urls", () => {
    const c = trackingConfig(
      { ...fullEnv, NEXT_PUBLIC_WEB_URL: "http://web.localhost:3002/", NEXT_PUBLIC_BUSINESS_URL: "http://business.localhost:3001" },
      false,
    );
    expect(c?.baseUrl).toBe("http://web.localhost:3002");
    expect(c?.ownHosts).toEqual(["web.localhost:3002", "business.localhost:3001"]);
  });

  for (const name of Object.keys(fullEnv)) {
    it(`is null without ${name}`, () => {
      expect(trackingConfig({ ...fullEnv, [name]: undefined }, false)).toBeNull();
    });
  }
  it("is null when disabled, on console transport, in testing mode, or with a bad secret", () => {
    expect(trackingConfig({ ...fullEnv, EMAIL_TRACKING_ENABLED: "false" }, false)).toBeNull();
    expect(trackingConfig({ ...fullEnv, EMAIL_TRANSPORT: "console" }, false)).toBeNull();
    expect(trackingConfig(fullEnv, true)).toBeNull();
    expect(trackingConfig({ ...fullEnv, EMAIL_TRACKING_SECRET: Buffer.alloc(16).toString("base64") }, false)).toBeNull();
  });

  it("has no production host fallback: both app urls are required", () => {
    expect(trackingConfig({ ...fullEnv, NEXT_PUBLIC_WEB_URL: "" }, false)).toBeNull();
    expect(trackingConfig({ ...fullEnv, NEXT_PUBLIC_BUSINESS_URL: "" }, false)).toBeNull();
  });

  it("references every NEXT_PUBLIC_ variable literally so Next inlines it at build time", () => {
    const source = readFileSync(new URL("./config.ts", import.meta.url), "utf8");
    for (const name of [
      "NEXT_PUBLIC_POSTHOG_KEY",
      "NEXT_PUBLIC_POSTHOG_HOST",
      "NEXT_PUBLIC_WEB_URL",
      "NEXT_PUBLIC_BUSINESS_URL",
    ]) {
      expect(source).toContain(`process.env.${name}`);
    }
  });
});

describe("clickRedirectConfig", () => {
  const redirectEnv = {
    EMAIL_TRACKING_SECRET: key.toString("base64"),
    NEXT_PUBLIC_WEB_URL: "http://web.localhost:3002/",
    NEXT_PUBLIC_BUSINESS_URL: "http://business.localhost:3001",
  };

  it("needs only the secret and the two app urls", () => {
    const c = clickRedirectConfig(redirectEnv);
    expect(c?.key.equals(key)).toBe(true);
    expect(c?.baseUrl).toBe("http://web.localhost:3002");
    expect(c?.ownHosts).toEqual(["web.localhost:3002", "business.localhost:3001"]);
  });

  it("survives tracking being switched off or half-configured", () => {
    const c = clickRedirectConfig({ ...redirectEnv, EMAIL_TRACKING_ENABLED: "false", EMAIL_TRANSPORT: "console" });
    expect(c?.baseUrl).toBe("http://web.localhost:3002");
  });

  for (const name of Object.keys(redirectEnv)) {
    it(`is null without ${name}`, () => {
      expect(clickRedirectConfig({ ...redirectEnv, [name]: undefined })).toBeNull();
    });
  }

  it("is null with a secret that is not 32 bytes", () => {
    expect(clickRedirectConfig({ ...redirectEnv, EMAIL_TRACKING_SECRET: Buffer.alloc(16).toString("base64") })).toBeNull();
  });
});

let errorSpy: ReturnType<typeof spyOn>;
let warnSpy: ReturnType<typeof spyOn>;
beforeEach(() => {
  errorSpy = spyOn(console, "error").mockImplementation(() => {});
  warnSpy = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});

const config: TrackingConfig = {
  key,
  baseUrl: "https://openbookings.co",
  ownHosts: ["openbookings.co", "business.openbookings.co"],
};
const html = `<html><body><a href="https://openbookings.co/bookings/1">View</a></body></html>`;
const fixed = { newId: () => "send-1", now: () => new Date("2026-11-15T10:00:00Z") };

function harness(over: Partial<Parameters<typeof trackMail>[1]> = {}) {
  const captured: ServerEvent[] = [];
  const consentCalls: string[] = [];
  const deps = {
    config,
    userIdByEmail: async () => "user-1",
    consentAccepted: async (u: string) => {
      consentCalls.push(u);
      return true;
    },
    capture: async (e: ServerEvent) => {
      captured.push(e);
    },
    ...fixed,
    ...over,
  };
  return { captured, consentCalls, deps };
}

describe("trackMail", () => {
  it("returns the html untouched without config", async () => {
    const h = harness({ config: null });
    const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
    expect(r.html).toBe(html);
    await r.onSent();
    expect(h.captured).toEqual([]);
  });

  it("leaves html untouched without consent", async () => {
    const h = harness({ consentAccepted: async () => false });
    const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
    expect(r.html).toBe(html);
    await r.onSent();
    expect(h.captured).toEqual([]);
  });

  it("leaves html untouched when no user matches a consented kind", async () => {
    const h = harness({ userIdByEmail: async () => null });
    const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
    expect(r.html).toBe(html);
  });

  it("instruments consented mail and captures email_sent", async () => {
    const h = harness();
    const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
    expect(r.html).toContain("/e/o/");
    expect(r.html).toContain("/e/c/");
    const pixel = /src="https:\/\/openbookings\.co\/e\/o\/([^"]+)"/.exec(r.html)![1]!;
    expect(openToken(pixel, key)).toMatchObject({ k: "booking_confirmed_guest", u: "user-1", s: "send-1" });
    const click = /href="https:\/\/openbookings\.co\/e\/c\/([^"]+)"/.exec(r.html)![1]!;
    expect(openToken(click, key)).toMatchObject({ l: "cta", d: "https://openbookings.co/bookings/1" });
    await r.onSent();
    expect(h.captured).toEqual([
      { distinctId: "user-1", event: "email_sent", properties: { email_kind: "booking_confirmed_guest", send_id: "send-1" } },
    ]);
    expect("anonymous" in h.captured[0]!).toBe(false);
  });

  it("leaves a team_invitation untouched when the invitee has no account", async () => {
    const h = harness({ userIdByEmail: async () => null });
    const r = await trackMail({ kind: "team_invitation", to: "a@b.c", html }, h.deps);
    expect(r.html).toBe(html);
    await r.onSent();
    expect(h.captured).toEqual([]);
  });

  it("gates a team_invitation on consent like every other kind", async () => {
    const asked: string[] = [];
    const h = harness({
      consentAccepted: async (u: string) => {
        asked.push(u);
        return false;
      },
    });
    const r = await trackMail({ kind: "team_invitation", to: "a@b.c", html }, h.deps);
    expect(r.html).toBe(html);
    expect(asked).toEqual(["user-1"]);
    await r.onSent();
    expect(h.captured).toEqual([]);
  });

  it("falls back to untouched html when a dependency throws", async () => {
    const h = harness({
      userIdByEmail: async () => {
        throw new Error("db down");
      },
    });
    const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
    expect(r.html).toBe(html);
    await r.onSent();
  });

  it("sends untouched html when the pre-send lookups exceed the time budget", async () => {
    const never = () => new Promise<never>(() => {});
    for (const over of [{ userIdByEmail: never }, { consentAccepted: never }]) {
      const h = harness({ ...over, lookupTimeoutMs: 20 });
      const started = Date.now();
      const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
      expect(Date.now() - started).toBeLessThan(1000);
      expect(r.html).toBe(html);
      await r.onSent();
      expect(h.captured).toEqual([]);
    }
    expect(warnSpy).toHaveBeenCalledWith("[email-tracking] consent lookup timed out, sending untouched html");
    expect(LOOKUP_TIMEOUT_MS).toBe(1500);
  });

  it("onSent never throws when capture rejects", async () => {
    const h = harness({
      capture: async () => {
        throw new Error("posthog down");
      },
    });
    const r = await trackMail({ kind: "booking_confirmed_guest", to: "a@b.c", html }, h.deps);
    await expect(r.onSent()).resolves.toBeUndefined();
  });
});

describe("isConsented", () => {
  const at = (v: string, analytics = true) => async () => ({ analytics, bannerVersion: v });
  it("is false without a consent row", async () => {
    expect(await isConsented("u", async () => null)).toBe(false);
  });
  it("is false for a banner version below the site's threshold", async () => {
    expect(await isConsented("u", at("1.1+privacy@2026-10-02/en"))).toBe(false);
  });
  it("is true for a banner version at the site's threshold", async () => {
    expect(await isConsented("u", at("2.0+privacy@2026-12-12/en"))).toBe(true);
  });
  it("is true for a host banner version at the threshold", async () => {
    expect(await isConsented("u", at("2.0+host-privacy@2026-12-14/en"))).toBe(true);
  });
  it("is false when analytics is declined", async () => {
    expect(await isConsented("u", at("2.0+privacy@2026-12-12/en", false))).toBe(false);
  });
  it("is false for an unparseable banner version", async () => {
    expect(await isConsented("u", at("x+y"))).toBe(false);
  });
});
