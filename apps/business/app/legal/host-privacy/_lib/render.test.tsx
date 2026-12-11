import { beforeEach, describe, expect, it } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

class NotFound extends Error {}

let loads = 0;
let sessionReads = 0;

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Error(`unexpected redirect to ${to}`);
    },
    notFound: () => {
      throw new NotFound();
    },
  }),
  "@/lib/auth": () => ({
    getServerSession: async () => {
      sessionReads++;
      return null;
    },
  }),
  // The text itself is MDX, which only Next compiles; a stub stands in.
  "@/lib/legal/host-privacy": () => {
    const v = {
      version: "2026-12-12",
      effectiveFrom: "2026-12-12",
      lastUpdated: "2026-12-12",
      load: async () => {
        loads++;
        return { default: () => null, title: "Privacy notice for hosts" };
      },
    };
    return {
      HOST_PRIVACY_VERSIONS: [v],
      getHostPrivacyVersion: (version: string) => (version === "2026-12-12" ? v : undefined),
    };
  },
}, ["@/lib/auth"]);

const { hostPrivacyVersionParams, renderHostPrivacy } = await import("./render");

beforeEach(() => {
  loads = 0;
  sessionReads = 0;
});

describe("Privacy notice for hosts page", () => {
  it("renders for a visitor without a session, and never asks for one", async () => {
    expect(await renderHostPrivacy("2026-12-12")).toBeTruthy();
    expect(loads).toBe(1);
    expect(sessionReads).toBe(0);
  });

  it("is a 404 for a version that was never published", async () => {
    await expect(renderHostPrivacy("1999-01-01")).rejects.toBeInstanceOf(NotFound);
  });

  it("prerenders every registered version", () => {
    expect(hostPrivacyVersionParams()).toEqual([{ version: "2026-12-12" }]);
  });
});
