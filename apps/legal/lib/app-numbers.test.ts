import { describe, expect, test } from "bun:test";
import { ENQUIRY_NOTE_RETENTION_YEARS, PRICE_HISTORY_RETENTION_YEARS, SECURITY_LOG_RETENTION_YEARS } from "@openbookings/db";
import type { CurrentLegalFile, PublishedLegal } from "@openbookings/site-config/legal";
import { APP_NUMBERS, differences } from "./app-numbers";
import { LEGAL_NUMBERS } from "./numbers";

const version = (v: string, effectiveFrom: string, numbers: Record<string, number>): PublishedLegal => ({
  version: v, effectiveFrom, numbers, url: "", copyUrl: "", textUrl: "", inShort: [],
});

describe("the numbers in the code", () => {
  test("every number has a value from the code", () => expect(Object.keys(APP_NUMBERS).sort()).toEqual(Object.keys(LEGAL_NUMBERS).sort()));

  test("the code has today's numbers", () =>
    expect(APP_NUMBERS).toMatchObject({ commissionPercent: 4.5, freeCancellationStandardDays: 7, reviewOpensHours: 24, hostSessionHours: 24, invitationDays: 7 }));

  test("the three host records are kept equally long, so one number states them", () => {
    expect(new Set([PRICE_HISTORY_RETENTION_YEARS, SECURITY_LOG_RETENTION_YEARS, ENQUIRY_NOTE_RETENTION_YEARS])).toEqual(new Set([APP_NUMBERS.hostRecordYears]));
  });
});

describe("what differs", () => {
  const app = { commissionPercent: 4.5, reviewWindowDays: 30 };
  const agrees = version("2.0", "2027-01-01", { commissionPercent: 4.5, reviewWindowDays: 30 });

  test("nothing, when the texts and the app agree or nothing is published", () => {
    const file: CurrentLegalFile = { "host-agreement": { current: agrees, upcoming: [] }, terms: { current: null, upcoming: [] } };
    expect(differences(file, app, "2027-01-15")).toEqual([]);
  });

  test("names the number, both values and the document", () => {
    const current = version("2.0", "2027-01-01", { commissionPercent: 5, reviewWindowDays: 30 });
    expect(differences({ "host-agreement": { current, upcoming: [] } }, app, "2027-01-15")).toEqual([
      "host-agreement 2.0 says Commission percent 5, the app has 4.5",
    ]);
  });

  test("an upcoming version is named from 14 days ahead", () => {
    const upcoming = [version("2.1", "2027-03-01", { commissionPercent: 5 })];
    const file: CurrentLegalFile = { "host-agreement": { current: agrees, upcoming } };
    expect(differences(file, app, "2027-02-14")).toEqual([]);
    expect(differences(file, app, "2027-02-15")).toEqual(["host-agreement 2.1 says Commission percent 5 from 2027-03-01, the app has 4.5"]);
  });
});
