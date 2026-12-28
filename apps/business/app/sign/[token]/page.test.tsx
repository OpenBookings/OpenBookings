import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
import type { InForce } from "@openbookings/site-config/legal";
import { signerErrorMessage } from "@/app/(onboarding)/onboarding/_lib/agreement-view";
import { AGREEMENT } from "@/lib/onboarding/example-agreement";

let request: unknown = null;
let agreement: InForce | null = AGREEMENT;

await mockModules(import.meta.dir, {
  "@/lib/onboarding/sign-requests": () => ({ loadSignRequestByToken: async () => request }),
  "@/lib/onboarding/sign-request-deps": () => ({ signRequestDeps: () => ({ agreement: async () => agreement }) }),
  "./actions": () => ({ acceptAsSigner: async () => ({ ok: true }) }),
});

const { default: SignPage, metadata } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const page = async () => renderToStaticMarkup(await SignPage({ params: Promise.resolve({ token: "t".repeat(43) }) }));

beforeEach(() => {
  request = null;
  agreement = AGREEMENT;
});

describe("the signer's page", () => {
  test("the text, In short, and the request's own signer and company", async () => {
    request = {
      signerName: "Piet Bakker",
      signerRole: "Director",
      legalCompanyName: "De Gouden Leeuw Hotels B.V.",
      docId: AGREEMENT.docId,
      hostName: "Jane de Vries",
      expiresAt: new Date("2026-12-25T10:00:00Z"),
    };
    const html = await page();
    const shown = text(html);
    expect(shown).toContain("You're accepting for De Gouden Leeuw Hotels B.V., asked by Jane de Vries.");
    expect(html).toContain(`<iframe title="Host Agreement" src="${AGREEMENT.copyUrl}"`);
    expect(shown).toContain("In short");
    expect(shown).toContain("Piet Bakker , Director for De Gouden Leeuw Hotels B.V.");
    expect(shown).toContain("I'm authorised to sign");
    expect(shown).toContain("Accept");
    expect(shown).not.toContain("Someone else signs");
    expect(shown).toContain("Privacy");
  });

  test("a link for an older version says so instead of showing the text", async () => {
    request = {
      signerName: "Piet Bakker",
      signerRole: "Director",
      legalCompanyName: "De Gouden Leeuw Hotels B.V.",
      docId: "host-agreement@1.0",
      hostName: "Jane de Vries",
      expiresAt: new Date("2026-12-25T10:00:00Z"),
    };
    const html = await page();
    expect(text(html)).toContain(signerErrorMessage("outdated", { hostName: "Jane de Vries", company: "" }));
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<button");
  });

  test("an unknown, used or expired link says only that", async () => {
    const html = await page();
    const shown = text(html);
    expect(shown).toContain("This link has expired");
    expect(shown).toContain("Ask the person who sent it to send a new one.");
    expect(html).not.toContain("<iframe");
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
