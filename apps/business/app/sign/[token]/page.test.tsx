import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";

let request: unknown = null;

await mockModules(import.meta.dir, {
  "next/navigation": () => ({ useRouter: () => ({ refresh: () => {} }) }),
  // The text is MDX, which only Next compiles; a stub stands in.
  "@/lib/legal/host-agreement": () => ({
    currentHostAgreement: () => ({
      version: "1.6",
      inShort: ["Guests pay you directly", "4.5% of the room price incl. VAT", "Never on tourist tax", "Ranked by price, nothing for sale"],
      load: async () => ({ default: () => "AGREEMENT-TEXT", title: "Host Agreement" }),
    }),
  }),
  "@/lib/onboarding/sign-requests": () => ({ loadSignRequestByToken: async () => request }),
  "@/lib/onboarding/sign-request-deps": () => ({ signRequestDeps: () => ({}) }),
  "./actions": () => ({ acceptAsSigner: async () => ({ ok: true }) }),
});

const { default: SignPage, metadata } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const page = async () => renderToStaticMarkup(await SignPage({ params: Promise.resolve({ token: "t".repeat(43) }) }));

beforeEach(() => {
  request = null;
});

describe("the signer's page", () => {
  test("the text, In short, and the request's own signer and company", async () => {
    request = {
      signerName: "Piet Bakker",
      signerRole: "Director",
      legalCompanyName: "De Gouden Leeuw Hotels B.V.",
      docId: "host-agreement@1.6",
      hostName: "Jane de Vries",
      expiresAt: new Date("2026-12-25T10:00:00Z"),
    };
    const shown = text(await page());
    expect(shown).toContain("You're accepting for De Gouden Leeuw Hotels B.V., asked by Jane de Vries.");
    expect(shown).toContain("AGREEMENT-TEXT");
    expect(shown).toContain("In short");
    expect(shown).toContain("Piet Bakker , Director for De Gouden Leeuw Hotels B.V.");
    expect(shown).toContain("I'm authorised to sign");
    expect(shown).toContain("Accept");
    expect(shown).not.toContain("Someone else signs");
    expect(shown).toContain("Privacy");
  });

  test("an unknown, used or expired link says only that", async () => {
    const shown = text(await page());
    expect(shown).toContain("This link has expired");
    expect(shown).toContain("Ask the person who sent it to send a new one.");
    expect(shown).not.toContain("AGREEMENT-TEXT");
  });

  test("never indexed", () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });

  test("the link's token never leaves in a Referer header", async () => {
    expect(metadata.referrer).toBe("no-referrer");
    const { default: config } = await import("../../../next.config");
    const rules = await config.headers!();
    const policy = (path: string) =>
      rules
        .filter((r) => new RegExp(`^${r.source.replace(":path*", ".*").replace("(.*)", ".*")}$`).test(path))
        .flatMap((r) => r.headers)
        .filter((h) => h.key === "Referrer-Policy")
        .at(-1)?.value;
    // Next applies matching rules in order; the last one with a key wins.
    expect(policy("/sign/abc")).toBe("no-referrer");
    expect(policy("/dashboard")).toBe("strict-origin-when-cross-origin");
  });
});
