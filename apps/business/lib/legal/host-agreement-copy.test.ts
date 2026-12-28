import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { hostAgreementCopyHtml, hostAgreementCopyPath, hostAgreementMdxToHtml } from "./host-agreement-copy";
import { HOST_AGREEMENT_VERSIONS, currentHostAgreement } from "./host-agreement";

const APP = join(import.meta.dir, "../..");
const mdx = (version: string) =>
  readFileSync(join(APP, "content/legal/host-agreement", version, "en.mdx"), "utf8");

describe("hostAgreementMdxToHtml", () => {
  test("turns the agreement's constructs into plain HTML", () => {
    const { title, body } = hostAgreementMdxToHtml(`export const title = "Host Agreement";

<Lead>

Short version.

- Guests pay **you** directly.
- See [the docs](https://docs.example.test/x).

</Lead>

<Section id="payments" number="4" title="Payments & Fees">

### 4.1 Payments

The Guest pays the Host
directly.

| Term | Definition |
|------|------------|
| **"Agreement"** | This <Agreement> |

</Section>

<Panel>

Accepted electronically.

</Panel>

<Section id="annex-a" title="Annex A: Data">

Text.

</Section>
`);
    expect(title).toBe("Host Agreement");
    expect(body).toBe(
      [
        `<div class="lead">`,
        `<p>Short version.</p>`,
        `<ul><li>Guests pay <strong>you</strong> directly.</li><li>See <a href="https://docs.example.test/x">the docs</a>.</li></ul>`,
        `</div>`,
        `<section id="payments"><h2>4. Payments &amp; Fees</h2>`,
        `<h3>4.1 Payments</h3>`,
        `<p>The Guest pays the Host directly.</p>`,
        `<table><thead><tr><th>Term</th><th>Definition</th></tr></thead><tbody><tr><td><strong>&quot;Agreement&quot;</strong></td><td>This &lt;Agreement&gt;</td></tr></tbody></table>`,
        `</section>`,
        `<div class="panel">`,
        `<p>Accepted electronically.</p>`,
        `</div>`,
        `<section id="annex-a"><h2>Annex A: Data</h2>`,
        `<p>Text.</p>`,
        `</section>`,
      ].join("\n"),
    );
  });

  test("a link to anything but http(s), mailto or a path is defused", () => {
    const scheme = ["java", "script:"].join("");
    expect(hostAgreementMdxToHtml(`See [x](${scheme}alert(1)).`).body).not.toContain(scheme);
  });

  test("an unknown component or heading level throws instead of vanishing from the copy", () => {
    expect(() => hostAgreementMdxToHtml("<Callout>\n\nx\n\n</Callout>")).toThrow("Unsupported MDX");
    expect(() => hostAgreementMdxToHtml("## Two")).toThrow("Unsupported heading");
  });
});

describe("stored copies", () => {
  test("the version hosts accept now has a copy to email", () => {
    expect(currentHostAgreement().loadCopy).toBeDefined();
  });

  for (const version of HOST_AGREEMENT_VERSIONS.filter((v) => v.loadCopy)) {
    test(`the stored copy of ${version.version} matches its text (regenerate: bun run scripts/render-host-agreement-copy.ts ${version.version})`, async () => {
      const stored = (await version.loadCopy!()).default.html;
      expect(stored).toBe(hostAgreementCopyHtml(mdx(version.version), version));
      expect(hostAgreementCopyPath(version.version)).toBe(`content/legal/host-agreement/${version.version}/en.copy.json`);
    });
  }

  test("the current copy holds the whole agreement: every section and both annexes", async () => {
    const html = (await currentHostAgreement().loadCopy!()).default.html;
    const sections = mdx(HOST_AGREEMENT_VERSION).match(/<Section /g)?.length ?? 0;
    expect(html.match(/<section /g)?.length).toBe(sections);
    expect(html).toContain(`Version ${HOST_AGREEMENT_VERSION}`);
    expect(html).toContain('id="annex-a"');
    expect(html).toContain('id="annex-b"');
  });
});
