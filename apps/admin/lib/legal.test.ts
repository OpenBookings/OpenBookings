import { expect, test } from "bun:test";
import { askApps } from "./legal";

test("asks the three apps where they are; an address that is missing or no address counts as no answer", async () => {
  const asked: string[] = [];
  const get = (async (url: string) => {
    asked.push(url);
    return Response.json({ policyVersions: ["2027-01-01"], legalFromDatabase: ["terms"] });
  }) as unknown as typeof fetch;

  expect(await askApps({ ADMIN_WEB_URL: " http://web:8080 ", ADMIN_BUSINESS_URL: "http://business:8081", ADMIN_SUPPORT_URL: "http://support-bot:8080" }, get)).toEqual(
    ["web", "business", "support-bot"].map((app) => ({ app, policyVersions: ["2027-01-01"], fromDatabase: ["terms"] })),
  );
  expect(asked).toEqual(["http://web:8080/api/health", "http://business:8081/api/health", "http://support-bot:8080/"]);

  const silent = ["web", "business", "support-bot"].map((app) => ({ app, policyVersions: null, fromDatabase: null }));
  expect(await askApps({ ADMIN_WEB_URL: "web:8080", ADMIN_BUSINESS_URL: "business.openbookings.co" }, get)).toEqual(silent);
});
