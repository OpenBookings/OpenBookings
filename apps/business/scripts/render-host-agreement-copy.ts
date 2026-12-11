/**
 * Writes the emailed copy of a Host Agreement version:
 *
 *   bun run scripts/render-host-agreement-copy.ts <version>
 *
 * Run from apps/business after adding a version's en.mdx and registering it
 * in lib/legal/host-agreement.ts (with `loadCopy`). The copy is what a host
 * gets attached to the email after accepting (lib/mailing/host-agreement-copy.ts);
 * lib/legal/host-agreement-copy.test.ts fails while it is missing or stale.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostAgreementCopyHtml, hostAgreementCopyPath } from "../lib/legal/host-agreement-copy";
import { getHostAgreementVersion } from "../lib/legal/host-agreement";

const version = process.argv[2];
const entry = version ? getHostAgreementVersion(version) : undefined;
if (!version || !entry) {
  console.error("Usage: bun run scripts/render-host-agreement-copy.ts <registered version>");
  process.exit(1);
}

const app = join(import.meta.dir, "..");
const mdx = readFileSync(join(app, "content/legal/host-agreement", version, "en.mdx"), "utf8");
const out = join(app, hostAgreementCopyPath(version));
writeFileSync(out, `${JSON.stringify({ html: hostAgreementCopyHtml(mdx, entry) }, null, 2)}\n`);
console.log(`Wrote ${out}`);
