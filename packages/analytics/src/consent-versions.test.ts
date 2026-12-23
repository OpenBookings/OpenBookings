import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  CONSENT_SITES,
  consentBannerVersion,
  emailTrackingAllowed,
  parseConsentVersion,
  readBannerVersion,
  type ConsentSite,
} from "./consent-versions";

describe("parseConsentVersion", () => {
  test.each([
    ["2", 2],
    ["2.0", 2],
    ["10", 10],
    ["1.1", null],
    ["x", null],
  ] as const)("%s", (raw, expected) => {
    expect(parseConsentVersion(raw)).toBe(expected);
  });
});

describe("consentBannerVersion", () => {
  test("joins the version and the document id", () => {
    expect(consentBannerVersion("guest", "privacy@2026-12-15/en")).toBe("3+privacy@2026-12-15/en");
  });
  test("without a document it is the version alone", () => {
    expect(consentBannerVersion("host")).toBe("2");
  });
});

describe("readBannerVersion", () => {
  test("host", () => {
    expect(readBannerVersion("2.0+host-privacy@2026-12-14/en")).toEqual({ version: 2, site: "host" });
  });
  test("guest with an unknown version", () => {
    expect(readBannerVersion("1.1+privacy@2026-10-03/en")).toEqual({ version: null, site: "guest" });
  });
});

describe("emailTrackingAllowed", () => {
  test("from the version Accept covered it", () => {
    expect(emailTrackingAllowed("2.0+privacy@2026-12-12/en")).toBe(true);
    expect(emailTrackingAllowed("2+host-privacy@2026-12-14/en")).toBe(true);
  });
  test("and in later versions, whose Accept still covers it", () => {
    expect(emailTrackingAllowed("3+privacy@2026-12-15/en")).toBe(true);
  });
  test("not before it", () => {
    expect(emailTrackingAllowed("1+privacy@2026-10-03/en")).toBe(false);
  });
  test("not when the site is unknown", () => {
    expect(emailTrackingAllowed("2")).toBe(false);
  });
});

// sha256 of each acceptCovers text, by site and version.
const PINNED: Record<ConsentSite, Record<number, string[]>> = {
  guest: {
    2: ["1be31ca837ab0ac53b422085dae55062409322823885905903d40bcbeef60043"],
    // Accept also covers keeping the last searches on the device.
    // The second text is a friendlier wording (2026-12-21) that covers the same.
    3: [
      "7bdd377858ecbd96b0d13bfe9773cc0c34d0caba8a0d83c0a9f06e5c259381f5",
      "bfb518085a65c94605e9ac705697c993b6a40b45ece5797356193f249f94da32",
    ],
  },
  host: {
    // The second text is a friendlier wording (2026-12-21) that covers the same.
    2: [
      "1be31ca837ab0ac53b422085dae55062409322823885905903d40bcbeef60043",
      "ea91f7a8968ebfcdda114e47af3fb2fd7c014a744c54ef9fb543e739d29e4a14",
    ],
  },
};

describe("Accept wording is pinned to its version", () => {
  test.each(["guest", "host"] as const)("%s", (site) => {
    const { version, acceptCovers } = CONSENT_SITES[site];
    const hash = createHash("sha256").update(acceptCovers).digest("hex");
    expect(
      PINNED[site][version] ?? [],
      `Changed what Accept covers on the ${site} site? Raise CONSENT_SITES.${site}.version and pin the new text under it. Only a wording fix that changes nothing may be pinned under the same version.`,
    ).toContain(hash);
  });
});
