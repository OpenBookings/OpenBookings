import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { HOST_AGREEMENT_TITLE } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_TITLE } from "@openbookings/authz/host-privacy";
import { SELF_HOSTED } from "@openbookings/site-config";
import { currentLegal, type LegalSlug } from "@openbookings/site-config/legal";
import { parseLegal, parseMdx, splitLong, type MdxPage } from "./mdx";
import { KnowledgeIndex, type KnowledgeChunk } from "./search";

/**
 * What each assistant may search. Each audience gets the texts that bind it,
 * and nothing else:
 *
 *  - hosts: the Business help docs, the Host Agreement and the Privacy notice
 *    for hosts;
 *  - guests: the Terms of Service and the Privacy Policy. There are no guest
 *    help docs yet (apps/docs/content/docs/guest says so); add them here when
 *    there are.
 *
 * The self-hosting docs are for people running their own install and are not
 * support material for either.
 *
 * The help docs are read from the repository, not copied into the bot: a copy
 * would go stale silently, because CI only runs a package's tests when that
 * package changes. The Docker image copies the folder in, and CI rebuilds the
 * bot's image when it changes (.github/workflows/ci.yml). Its numbers are
 * checked against the code's constants (apps/docs/lib/claims.test.ts).
 *
 * The legal texts are the versions in force on the legal site (apps/legal).
 */

/** The repository root: src/knowledge → src → support-bot → apps → root. */
export const REPO_ROOT = resolve(import.meta.dir, "../../../..");

const BUSINESS_DOCS = join(REPO_ROOT, "apps/docs/content/docs/business");

/** Longest passage the search returns; longer sections are split. */
const MAX_PASSAGE_CHARS = 1_500;

/** Help pages that only hold for a hotel with a channel manager connected, and the words that name that. */
const CHANNEL_MANAGER_PAGES = "/business/channel-managers";
const CHANNEL_MANAGER_WORDS = ["channel", "SiteMinder", "minder"];

function mdxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".mdx"))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

function chunksOf(source: string, page: MdxPage, link: string, version: string | null): KnowledgeChunk[] {
  return page.sections.flatMap((s) => {
    const title = s.heading === page.title ? page.title : `${page.title} › ${s.heading}`;
    return splitLong(s.text, MAX_PASSAGE_CHARS).map((piece) => ({
      source,
      title,
      url: s.anchor ? `${link}#${s.anchor}` : link,
      version,
      text: piece,
    }));
  });
}

function helpDocs(docsUrl: string): KnowledgeChunk[] {
  return mdxFiles(BUSINESS_DOCS).flatMap((file) => {
    // business/getting-paid/index.mdx → /business/getting-paid
    const page = `/business/${relative(BUSINESS_DOCS, file)}`.replace(/\.mdx$/, "").replace(/\/index$/, "");
    const chunks = chunksOf("Help docs", parseMdx(readFileSync(file, "utf8"), page), `${docsUrl}${page}`, null);
    return page === CHANNEL_MANAGER_PAGES || page.startsWith(`${CHANNEL_MANAGER_PAGES}/`)
      ? chunks.map((chunk) => ({ ...chunk, topicWords: CHANNEL_MANAGER_WORDS }))
      : chunks;
  });
}

type LegalSite = { env?: Record<string, string | undefined>; fetch?: typeof fetch };

/** The legal site may be starting up when the bot does. */
const LEGAL_TIMEOUT_MS = 20_000;

/** Throws without a text: a bot that doesn't know the rules must not answer about them. */
async function legalText(slug: LegalSlug, name: string, { env, fetch: get = fetch }: LegalSite): Promise<KnowledgeChunk[]> {
  const inForce = await currentLegal(slug, { env, fetch: get, timeoutMs: LEGAL_TIMEOUT_MS });
  if (!inForce?.textUrl) throw new Error(`No ${slug} on the legal site (NEXT_PUBLIC_LEGAL_SITE_URL)`);
  const response = await get(inForce.textUrl, { signal: AbortSignal.timeout(LEGAL_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The legal site answered ${response.status} for the text of ${slug}`);
  // That version's address: the text the bot read is the text the link shows,
  // even after a newer version is published.
  const chunks = chunksOf(name, parseLegal(await response.text(), name), inForce.url, inForce.version);
  if (chunks.length === 0) throw new Error(`The text of ${slug} on the legal site is empty`);
  return chunks;
}

export type Knowledge = { guest: KnowledgeIndex; host: KnowledgeIndex };

/**
 * Read and index every source. Throws if one is missing or empty. A
 * self-hosted bot knows only the help docs: the legal texts are OpenBookings
 * B.V.'s, not its operator's.
 */
export async function loadKnowledge(
  docsUrl: string,
  { selfHosted = SELF_HOSTED, ...site }: LegalSite & { selfHosted?: boolean } = {},
): Promise<Knowledge> {
  const docs = helpDocs(docsUrl);
  if (docs.length === 0) throw new Error("The help docs are empty");
  if (selfHosted) return { guest: new KnowledgeIndex([]), host: new KnowledgeIndex(docs) };

  const [terms, privacy, agreement, hostPrivacy] = await Promise.all([
    legalText("terms", "Terms of Service", site),
    legalText("privacy", "Privacy Policy", site),
    legalText("host-agreement", HOST_AGREEMENT_TITLE, site),
    legalText("host-privacy", HOST_PRIVACY_TITLE, site),
  ]);
  return {
    guest: new KnowledgeIndex([...terms, ...privacy]),
    host: new KnowledgeIndex([...docs, ...agreement, ...hostPrivacy]),
  };
}
