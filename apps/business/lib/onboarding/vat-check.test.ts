import { describe, expect, test } from "bun:test";
import { ViesUnavailableError, type ViesDeps } from "@openbookings/billing/vies";
import { checkCompanyVat } from "./vat-check";

const requester = { countryCode: "NL" as const, vatNumber: "123456789B01" };
const checkedAt = new Date("2026-12-11T10:00:00.000Z");

function fakeCheck(answer: { valid: boolean; name?: string | null; address?: string | null } | Error) {
  const calls: { vat: string; deps: ViesDeps }[] = [];
  const check = async (vat: string, deps: ViesDeps) => {
    calls.push({ vat, deps });
    if (answer instanceof Error) throw answer;
    return { valid: answer.valid, requestId: "WAPI1", checkedAt, name: answer.name ?? null, address: answer.address ?? null };
  };
  return { check, calls };
}

describe("checkCompanyVat", () => {
  test("checks Dutch numbers too, quickly: one retry and a 5 s timeout", async () => {
    const { check, calls } = fakeCheck({
      valid: true,
      name: "DE GOUDEN LEEUW HOTELS B.V.",
      address: "HERENGRACHT 00214\n1016BS AMSTERDAM",
    });
    const result = await checkCompanyVat("nl 8593.7124-6b01", { check, requester });
    expect(result).toEqual({
      status: "verified",
      vies: {
        vatNumber: "NL859371246B01",
        valid: true,
        requestId: "WAPI1",
        checkedAt: checkedAt.toISOString(),
        name: "DE GOUDEN LEEUW HOTELS B.V.",
        address: "HERENGRACHT 00214\n1016BS AMSTERDAM",
      },
    });
    expect(calls[0]!.vat).toBe("NL859371246B01");
    expect(calls[0]!.deps).toMatchObject({ requester, retryDelaysMs: [1000], timeoutMs: 5000 });
  });

  test("an unknown number is invalid, with the answer to store", async () => {
    const result = await checkCompanyVat("DE123456789", { check: fakeCheck({ valid: false }).check, requester });
    expect(result.status).toBe("invalid");
    expect(result.vies?.valid).toBe(false);
  });

  test("VIES being down is unavailable, and nothing is stored", async () => {
    const result = await checkCompanyVat("DE123456789", {
      check: fakeCheck(new ViesUnavailableError()).check,
      requester,
    });
    expect(result).toEqual({ status: "unavailable" });
  });

  test("without OpenBookings' own VAT number no check is made", async () => {
    const { check, calls } = fakeCheck({ valid: true });
    expect(await checkCompanyVat("DE123456789", { check, requester: null })).toEqual({ status: "not_configured" });
    expect(calls).toHaveLength(0);
  });

  test("a number without a country prefix is not sent", async () => {
    const { check, calls } = fakeCheck({ valid: true });
    expect(await checkCompanyVat("123", { check, requester })).toEqual({ status: "invalid" });
    expect(calls).toHaveLength(0);
  });

  test("other errors are not swallowed", async () => {
    await expect(
      checkCompanyVat("DE123456789", { check: fakeCheck(new Error("bug")).check, requester }),
    ).rejects.toThrow("bug");
  });
});
