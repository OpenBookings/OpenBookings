import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chatwootRetention } from "./index";

type Call = { url: string; method: string; headers: Headers; body: unknown };
const calls: Call[] = [];
let responses: Array<{ status: number; body: unknown }> = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls.length = 0;
  responses = [];
  process.env.CHATWOOT_BASE_URL = "https://chat.example.test/";
  process.env.CHATWOOT_ACCOUNT_ID = "7";
  process.env.CHATWOOT_BOT_ACCESS_TOKEN = "bot-token";
  process.env.CHATWOOT_ADMIN_ACCESS_TOKEN = "admin-token";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const next = responses.shift() ?? { status: 200, body: {} };
    return new Response(next.body === undefined ? "" : JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.CHATWOOT_ADMIN_ACCESS_TOKEN;
});

describe("chatwootRetention", () => {
  test("is configured only with an administrator's token", () => {
    expect(chatwootRetention.configured()).toBe(true);
    delete process.env.CHATWOOT_ADMIN_ACCESS_TOKEN;
    expect(chatwootRetention.configured()).toBe(false);
  });

  test("finds conversations with no activity since the cutoff day, as the administrator", async () => {
    responses.push({
      status: 200,
      body: { meta: { all_count: 2 }, payload: [{ id: 11, meta: { sender: { id: 501 } } }, { id: 12, meta: { sender: {} } }] },
    });
    const found = await chatwootRetention.inactiveConversations(new Date("2024-12-11T05:00:00Z"), 2);

    expect(found).toEqual([
      { id: 11, contactId: 501 },
      { id: 12, contactId: null },
    ]);
    expect(calls[0]!.url).toBe("https://chat.example.test/api/v1/accounts/7/conversations/filter?page=2");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.headers.get("api_access_token")).toBe("admin-token");
    expect(calls[0]!.body).toEqual({
      payload: [
        { attribute_key: "last_activity_at", filter_operator: "is_less_than", values: ["2024-12-11"], query_operator: null },
      ],
    });
  });

  test("finds contacts with no activity since the cutoff day", async () => {
    responses.push({ status: 200, body: { meta: { count: 1 }, payload: [{ id: 501 }] } });
    expect(await chatwootRetention.inactiveContacts(new Date("2024-12-11T05:00:00Z"), 1)).toEqual([501]);
    expect(calls[0]!.url).toBe("https://chat.example.test/api/v1/accounts/7/contacts/filter?page=1");
    expect(calls[0]!.body).toEqual({
      payload: [
        { attribute_key: "last_activity_at", filter_operator: "is_less_than", values: ["2024-12-11"], query_operator: null },
      ],
    });
  });

  test("deletes a conversation and a contact; counts a contact's conversations", async () => {
    responses.push({ status: 200, body: undefined }, { status: 200, body: { payload: [{ id: 1 }] } }, { status: 200, body: undefined });
    await chatwootRetention.deleteConversation(11);
    expect(await chatwootRetention.contactHasConversations(501)).toBe(true);
    await chatwootRetention.deleteContact(501);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "DELETE https://chat.example.test/api/v1/accounts/7/conversations/11",
      "GET https://chat.example.test/api/v1/accounts/7/contacts/501/conversations",
      "DELETE https://chat.example.test/api/v1/accounts/7/contacts/501",
    ]);
    for (const c of calls) expect(c.headers.get("api_access_token")).toBe("admin-token");
  });

  test("a refused call is an error", async () => {
    responses.push({ status: 401, body: { error: "unauthorized" } });
    await expect(chatwootRetention.deleteConversation(11)).rejects.toThrow(/401/);
  });

  test("never uses the bot's token", async () => {
    delete process.env.CHATWOOT_ADMIN_ACCESS_TOKEN;
    await expect(chatwootRetention.deleteConversation(11)).rejects.toThrow(/CHATWOOT_ADMIN_ACCESS_TOKEN/);
    expect(calls).toHaveLength(0);
  });
});
