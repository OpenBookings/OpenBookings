import { describe, expect, test } from "bun:test";
import {
  CONNECT_OWNER_METADATA_KEY,
  buildConnectAccountParams,
  buildConnectAccountRequestOptions,
  connectAccountIdempotencyKey,
} from "./accounts";

const host = { email: "owner@example.com", legalCompanyName: "Acme Hotels BV", country: "be" };

describe("buildConnectAccountParams", () => {
  test("gives the host a full Stripe Dashboard, with Stripe owning requirements, losses and fees", () => {
    expect(buildConnectAccountParams(host).controller).toEqual({
      stripe_dashboard: { type: "full" },
      requirement_collection: "stripe",
      losses: { payments: "stripe" },
      fees: { payer: "account" },
    });
  });

  test("uses the host's own country, upper-cased", () => {
    expect(buildConnectAccountParams(host).country).toBe("BE");
  });

  test("refuses to guess a country", () => {
    expect(() => buildConnectAccountParams({ ...host, country: "" })).toThrow();
    expect(() => buildConnectAccountParams({ ...host, country: "Netherlands" })).toThrow();
  });

  test("leaves business type and company details for the host to enter in Stripe", () => {
    const params = buildConnectAccountParams(host);
    expect(params.business_type).toBeUndefined();
    expect(params.company).toBeUndefined();
    expect(params.business_profile).toEqual({ name: "Acme Hotels BV" });
    expect(params.email).toBe("owner@example.com");
  });

  test("requests what direct charges need", () => {
    expect(buildConnectAccountParams(host).capabilities).toEqual({
      card_payments: { requested: true },
      transfers: { requested: true },
    });
  });
});

describe("owner binding", () => {
  test("stamps the creating user on the account", () => {
    expect(buildConnectAccountParams({ ...host, userId: "user-1" }).metadata).toEqual({
      [CONNECT_OWNER_METADATA_KEY]: "user-1",
    });
  });

  test("sends no metadata when there is no user to bind", () => {
    expect(buildConnectAccountParams(host).metadata).toBeUndefined();
  });
});

describe("buildConnectAccountRequestOptions", () => {
  test("keys the create on the user, the same key every time", () => {
    const options = buildConnectAccountRequestOptions({ ...host, userId: "user-1" });
    expect(options).toEqual({ idempotencyKey: "connect-account:user-1" });
    expect(buildConnectAccountRequestOptions({ ...host, userId: "user-1", legalCompanyName: "Renamed BV" })).toEqual(options);
    expect(connectAccountIdempotencyKey("user-1")).toBe("connect-account:user-1");
  });

  test("two users never share a key", () => {
    expect(buildConnectAccountRequestOptions({ ...host, userId: "user-2" }).idempotencyKey).not.toBe(
      buildConnectAccountRequestOptions({ ...host, userId: "user-1" }).idempotencyKey,
    );
  });

  test("an explicit key wins; no user and no key sends none", () => {
    expect(buildConnectAccountRequestOptions({ ...host, userId: "user-1" }, { idempotencyKey: "k" })).toEqual({ idempotencyKey: "k" });
    expect(buildConnectAccountRequestOptions(host)).toEqual({});
  });
});
