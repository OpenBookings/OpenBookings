/**
 * Once: today's four English texts as drafts. Removed when the texts leave the
 * apps. Fails when a word or a table row would get lost.
 *
 *   bun --env-file=.env.local scripts/import-current.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LegalSlug } from "@openbookings/site-config/legal";
import { convertLexicalToPlaintext } from "@payloadcms/richtext-lexical/plaintext";
import { getPayload } from "payload";
import { fromMarkdown, toMarkdown } from "@/lib/editor";
import { amsterdamToday } from "@/lib/in-force";
import { LEGAL_NUMBERS, numberProblems } from "@/lib/numbers";
import { headingId } from "@openbookings/site-config/legal";
import { renderText } from "@/lib/render";
import config from "@/payload.config";

const FILES: Record<LegalSlug, string> = {
  terms: "web/content/legal/terms/2026-12-18",
  privacy: "web/content/legal/privacy/2026-12-27",
  "host-agreement": "business/content/legal/host-agreement/1.10",
  "host-privacy": "business/content/legal/host-privacy/2026-12-27",
};

const NUMBERS: Record<keyof typeof LEGAL_NUMBERS, number> = {
  commissionPercent: 4.5, commissionNoticeDays: 30, terminationNoticeDays: 30, freeCancellationFlexHours: 24,
  freeCancellationStandardDays: 7, hostRefundReviewDays: 14, guestProblemReportHours: 72, exceptionAnswerHours: 72,
  nonRefundableAdvicePercent: 10, reviewOpensHours: 24, reviewWindowDays: 30, moderationDeadlineHours: 72,
  moderationRecordMonths: 12, consentYears: 5, messageDays: 365, appGuestNameDays: 30, hostSessionHours: 24,
  invitationDays: 7, invitationKeptDays: 30, signRequestDays: 14, recentSearchDays: 90, hostRecordYears: 2, supportBotDays: 90,
};

const IN_SHORT = ["Guests pay you directly", "4.5% of the room price incl. VAT", "Never on tourist tax", "Ranked by price, nothing for sale"];

const source = (slug: LegalSlug) => readFileSync(join(import.meta.dirname, "../..", FILES[slug], "en.mdx"), "utf8");

/** Today's section address (`#sharing`) to the new one, which follows the title. */
const anchors = (slug: LegalSlug) =>
  new Map([...source(slug).matchAll(/<Section id="([^"]*)"(?: number="[^"]*")? title="([^"]*)"/g)].map(([, id, title]) => [id!, headingId(title!)]));

function moveLink(slug: LegalSlug, href: string): string {
  const [address = "", anchor] = href.split("#");
  const path = address.replace(/^https:\/\/(business\.)?openbookings\.co(?=\/legal\/)/, "");
  if (path === "/legal/review-rules") return "https://openbookings.co/legal/review-rules";
  const target = /^\/legal\/(?:en\/)?([a-z-]+)$/.exec(path)?.[1] as LegalSlug | undefined;
  if (!target && address) return href;
  if (target && !(target in FILES)) throw new Error(`${slug}: unknown link ${href}`);
  if (!anchor) return `/${target}`;
  const id = anchors(target ?? slug).get(anchor);
  if (!id) throw new Error(`${slug}: ${href} leads nowhere`);
  return `${target ? `/${target}` : ""}#${id}`;
}

function toPlainMarkdown(slug: LegalSlug, mdx: string): string {
  const markdown = mdx
    .replace(/^export const title = .*$/m, "")
    .replace(/<Section id="[^"]*" number="([^"]*)" title="([^"]*)">/g, "## $1. $2")
    .replace(/<Section id="[^"]*" title="([^"]*)">/g, "## $1")
    .replace(/<DataCard title="([^"]*)">/g, "### $1")
    .replace(/<Callout title="([^"]*)">/g, "**$1**")
    .replace(/<Meta(?: why="([^"]*)")?(?: basis="([^"]*)")? \/>/g, (_, why?: string, basis?: string) =>
      [why && `**Why:** ${why}`, basis && `**Legal basis:** ${basis}`].filter(Boolean).join("\n\n"),
    )
    .replace(/^ *<Choice label="([^"]*)">([^<]*)<\/Choice>/gm, "- **$1:** $2")
    .replace(/<DashList items=\{\[([\s\S]*?)\]\} \/>/g, (_, items: string) => [...items.matchAll(/"([^"]*)"/g)].map((m) => `- ${m[1]}`).join("\n"))
    .replace(/<\/?(Lead|Note|Panel|CardGroup|ChoiceList)>|<\/(Section|DataCard|Callout)>/g, "")
    .replace(/\]\(([^)]*)\)/g, (_, href: string) => `](${moveLink(slug, href)})`)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const left = /<\/?[A-Z][^>]*>|\{[^}]*\}/.exec(markdown);
  if (left) throw new Error(`${slug}: don't know what to do with ${left[0]}`);
  return markdown;
}

const words = (s: string) => s.match(/[\p{L}\p{N}]+/gu) ?? [];
/** The words a reader saw, straight from the source: no tag names, no addresses. */
const sourceWords = (mdx: string) =>
  words(
    mdx
      .replace(/^export const title = .*$/m, "")
      .replace(/\]\([^)]*\)/g, "]")
      .replace(/ id="[^"]*"/g, "")
      .replace(/<\/?[A-Z][A-Za-z]*/g, " ")
      .replace(/ (number|title|label|why|basis|items)=/g, " "),
  );
const tableRows = (markdown: string) => (markdown.match(/^\|(?! ?:?-)/gm) ?? []).length;

function lost(before: string[], after: string[]): string[] {
  const left = new Map<string, number>();
  for (const w of after) left.set(w, (left.get(w) ?? 0) + 1);
  return before.filter((w) => {
    const n = left.get(w) ?? 0;
    left.set(w, n - 1);
    return n < 1;
  });
}

const payload = await getPayload({ config });
if ((await payload.count({ collection: "versions" })).totalDocs) throw new Error("There are versions already; nothing imported");

const drafts = await Promise.all(
  (Object.keys(FILES) as LegalSlug[]).map(async (slug) => {
    const mdx = source(slug);
    const markdown = toPlainMarkdown(slug, mdx);
    const text = await fromMarkdown(markdown);
    const missing = lost(sourceWords(mdx), words(convertLexicalToPlaintext({ data: text })));
    const rows = tableRows(mdx) - tableRows(await toMarkdown(text));
    const { html } = renderText(text);
    const dead = [...html.matchAll(/href="#([^"]*)"/g)].filter(([, id]) => !html.includes(`id="${id}"`)).map(([, id]) => id);
    const numbers = Object.fromEntries(Object.entries(NUMBERS).filter(([key]) => (LEGAL_NUMBERS[key as keyof typeof NUMBERS].documents as readonly string[]).includes(slug)));
    const wrong = numberProblems(slug, convertLexicalToPlaintext({ data: text }), numbers);
    console.log(`${slug}: ${missing.length} words lost, ${rows} rows lost, ${dead.length} dead links${wrong.length ? `; ${wrong.join("; ")}` : ""}`);
    if (missing.length || rows || dead.length || wrong.length) {
      console.log("  ", missing.slice(0, 20).join(" "), dead.join(" "));
      process.exitCode = 1;
    }
    return {
      document: slug, version: "2.0", effectiveFrom: amsterdamToday(new Date()), state: "draft" as const, text,
      inShort: slug === "host-agreement" ? IN_SHORT.map((line) => ({ line })) : [],
      keyNumbers: Object.entries(numbers).map(([key, value]) => ({ key: key as keyof typeof NUMBERS, value })),
    };
  }),
);
if (!process.exitCode) for (const data of drafts) await payload.create({ collection: "versions", data: data as never });
process.exit();
