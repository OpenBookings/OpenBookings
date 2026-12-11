import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { forwardAuthEvent } from "./tirreno";

/**
 * Tirreno is not live, and the Privacy notice for hosts doesn't name it: a
 * sign-in must reach nobody unless an operator sets both variables. If it is
 * ever switched on, the notice needs a line and a vendor row first.
 */
const realFetch = globalThis.fetch;
const sent: string[] = [];
const event = { action: "sign-in", userId: "u1", ip: "203.0.113.7", userAgent: "UA", newDevice: false };

beforeEach(() => {
  sent.length = 0;
  delete process.env.TIRRENO_URL;
  delete process.env.TIRRENO_API_KEY;
  globalThis.fetch = (async (input: string | URL | Request) => {
    sent.push(String(input));
    return new Response("{}");
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.TIRRENO_URL;
  delete process.env.TIRRENO_API_KEY;
});

describe("Tirreno feed", () => {
  test("sends nothing while neither variable is set", async () => {
    await forwardAuthEvent(event);
    expect(sent).toEqual([]);
  });

  test("sends nothing with only one of the two", async () => {
    process.env.TIRRENO_URL = "https://tirreno.example.test";
    await forwardAuthEvent(event);
    delete process.env.TIRRENO_URL;
    process.env.TIRRENO_API_KEY = "key";
    await forwardAuthEvent(event);
    expect(sent).toEqual([]);
  });

  test("sends only when both are set", async () => {
    process.env.TIRRENO_URL = "https://tirreno.example.test/";
    process.env.TIRRENO_API_KEY = "key";
    await forwardAuthEvent(event);
    expect(sent).toEqual(["https://tirreno.example.test/sensor/"]);
  });
});
