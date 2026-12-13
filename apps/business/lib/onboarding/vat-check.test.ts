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
    const result = await checkCompanyVat("nl 8593.7124-6b01", { check, requester, log: () => {} });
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

  test("without OpenBookings' own VAT number VIES is still asked, so the form can fill in", async () => {
    const { check, calls } = fakeCheck({ valid: true, name: "HOTEL B.V.", address: "STRAAT 1\n1011 AA AMSTERDAM" });
    const result = await checkCompanyVat("NL859371244B01", { check, requester: null, log: () => {} });
    expect(result.status).toBe("verified");
    expect(result.vies?.name).toBe("HOTEL B.V.");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.deps.requester).toBeNull();
  });

  test("each check logs its outcome, without the name, address or full number", async () => {
    const lines: unknown[] = [];
    const log = (entry: unknown) => lines.push(entry);
    await checkCompanyVat("NL859371244B01", { check: fakeCheck({ valid: true, name: "HOTEL B.V." }).check, requester: null, log });
    await checkCompanyVat("123", { check: fakeCheck({ valid: true }).check, requester, log });
    await checkCompanyVat("DE123456789", { check: fakeCheck(new ViesUnavailableError("MS_UNAVAILABLE")).check, requester, log });
    expect(lines[0]).toMatchObject({ vat: "NL…B01", outcome: "verified", requester: false, name: true, address: false });
    expect(lines[1]).toMatchObject({ outcome: "not-sent" });
    expect(lines[2]).toMatchObject({ vat: "DE…789", outcome: "unavailable", reason: "MS_UNAVAILABLE" });
    expect(JSON.stringify(lines)).not.toContain("HOTEL");
    expect(JSON.stringify(lines)).not.toContain("859371244");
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
