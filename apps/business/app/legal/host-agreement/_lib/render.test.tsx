import { beforeEach, describe, expect, it } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

class NotFound extends Error {}

let loads = 0;

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    notFound: () => {
      throw new NotFound();
    },
  }),
  // The text itself is MDX, which only Next compiles; a stub stands in.
  "@/lib/legal/host-agreement": () => {
    const v = {
      version: "1.3",
      effectiveFrom: "2026-11-18",
      lastUpdated: "2026-11-18",
      load: async () => {
        loads++;
        return { default: () => null, title: "Host Agreement" };
      },
    };
    return { getHostAgreementVersion: (version: string) => (version === "1.3" ? v : undefined) };
  },
});

const { renderHostAgreement } = await import("./render");

beforeEach(() => {
  loads = 0;
});

describe("Host Agreement page", () => {
  it("renders the text for anyone", async () => {
    expect(await renderHostAgreement("1.3")).toBeTruthy();
    expect(loads).toBe(1);
  });

  it("is a 404 for a version that was never published", async () => {
    await expect(renderHostAgreement("9.9")).rejects.toBeInstanceOf(NotFound);
  });
});
