import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { HOST_PRIVACY_TITLE } from "@openbookings/authz/host-privacy";
import type { LegalDocument } from "@openbookings/legal/types";
import { repoLegalTexts, type LegalTexts } from "./legal-texts";
import { parseMdx, splitLong } from "./mdx";
import { KnowledgeIndex, type KnowledgeChunk } from "./search";

/**
 * What each assistant may search. Each audience gets the texts that bind it,
 * and nothing else:
 *
 *  - hosts: the Business help docs, the current Host Agreement and the
 *    current Privacy notice for hosts;
 *  - guests: the current Terms of Service and Privacy Policy (English: the
 *    other locales are unreviewed drafts). There are no guest help docs yet
 *    (apps/docs/content/docs/guest says so); add them here when there are.
 *
 * For a question about one booking, the Terms or Annex B are the ones it was
 * made under (knowledgeFor in ./index).
 *
 * The self-hosting docs are for people running their own install and are not
 * support material for either.
 *
 * The help docs are read from the repository at startup, not copied into the
 * bot: a copy would go stale silently, because CI only runs a package's tests
 * when that package changes. The Docker image copies these folders in, and CI
 * rebuilds the bot's image when they change (.github/workflows/ci.yml). The
 * legal texts come from there too, or from the database (./legal-texts).
 *
 * Every text here is checked against the code's constants by its own tests
 * (apps/docs/lib/claims.test.ts, apps/web/lib/legal/*.test.ts,
 * apps/business/lib/legal/host-agreement.test.ts and host-privacy.test.ts),
 * which is what makes it safe
 * for the bot to repeat.
 */

/** The source name of the help docs, which always describe today's rules. */
export const HELP_DOCS = "Help docs";

/** The repository root: src/knowledge → src → support-bot → apps → root. */
export const REPO_ROOT = resolve(import.meta.dir, "../../../..");

export const KNOWLEDGE_PATHS = {
  businessDocs: "apps/docs/content/docs/business",
} as const;

/** Sections of the help docs that restate Annex B as it is today: a booking with older rules doesn't get them. */
const HELP_ON_ANNEX_B = [
  "When your town taxes nights not stayed",
  "When something is wrong with the stay",
  "Travel bans and emergencies",
  "When a guest asks for an exception",
].map((heading) => `Cancellations and no-shows › ${heading}`);

/** Longest passage the search returns; longer sections are split. */
const MAX_PASSAGE_CHARS = 1_500;

/** Help pages that only hold for a hotel with a channel manager connected, and the words that name that. */
const CHANNEL_MANAGER_PAGES = "/business/channel-managers";
const CHANNEL_MANAGER_WORDS = ["channel", "SiteMinder", "minder"];

export type KnowledgeUrls = { docs: string; web: string; business: string };

function mdxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".mdx"))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

function chunksOf(
  source: string,
  text: string,
  fallbackTitle: string,
  link: (anchor: string | null) => string,
  version: string | null,
  keep: (anchor: string | null) => boolean = () => true,
): KnowledgeChunk[] {
  const page = parseMdx(text, fallbackTitle);
  return page.sections.filter((s) => keep(s.anchor)).flatMap((s) => {
    const title = s.heading === page.title ? page.title : `${page.title} › ${s.heading}`;
    return splitLong(s.text, MAX_PASSAGE_CHARS).map((piece) => ({
      source,
      title,
      url: link(s.anchor),
      version,
      text: piece,
    }));
  });
}

/** The text of one version. Throws rather than guess: an old version quoted as current is exactly the false information this tool must not produce. */
function textOf(texts: LegalTexts, document: LegalDocument, version: string): string {
  const found = texts[document].find((v) => v.version === version);
  if (!found) throw new Error(`No text of ${document} ${version}`);
  return found.read();
}

const ANNEX_B = "annex-b";

/** `annexB`: the version whose cancellation rules to give; null for none. The rest of the agreement is always the current one. */
export function hostChunks(root: string, urls: KnowledgeUrls, texts: LegalTexts, annexB: string | null = texts["host-agreement"][0]!.version): KnowledgeChunk[] {
  const current = texts["host-agreement"][0]!.version;
  const docsDir = join(root, KNOWLEDGE_PATHS.businessDocs);
  const allDocs = mdxFiles(docsDir).flatMap((file) => {
    // business/getting-paid/index.mdx → /business/getting-paid
    const page = `/business/${relative(docsDir, file)}`.replace(/\.mdx$/, "").replace(/\/index$/, "");
    const chunks = chunksOf(
      HELP_DOCS,
      readFileSync(file, "utf8"),
      page,
      (anchor) => `${urls.docs}${page}${anchor ? `#${anchor}` : ""}`,
      null,
    );
    return page === CHANNEL_MANAGER_PAGES || page.startsWith(`${CHANNEL_MANAGER_PAGES}/`)
      ? chunks.map((chunk) => ({ ...chunk, topicWords: CHANNEL_MANAGER_WORDS }))
      : chunks;
  });
  const gone = HELP_ON_ANNEX_B.filter((title) => !allDocs.some((c) => c.title === title));
  if (gone.length > 0) throw new Error(`Help sections not found, update HELP_ON_ANNEX_B: ${gone.join("; ")}`);
  const docs = allDocs.flatMap((chunk) => {
    if (!HELP_ON_ANNEX_B.includes(chunk.title)) return [chunk];
    return annexB === current ? [{ ...chunk, perBooking: true as const }] : [];
  });
  const agreementOf = (version: string, keep: (anchor: string | null) => boolean) =>
    chunksOf(
      "Host Agreement",
      textOf(texts, "host-agreement", version),
      "Host Agreement",
      // The agreement's headings carry their section numbers; the page has no
      // stable anchors, so the link is the version's page and the title names
      // the section.
      () => `${urls.business}/legal/host-agreement/v/${version}`,
      version,
      keep,
    );
  const agreement = [
    ...agreementOf(current, (anchor) => anchor !== ANNEX_B),
    ...(annexB ? agreementOf(annexB, (anchor) => anchor === ANNEX_B) : []).map((chunk) => ({ ...chunk, perBooking: true as const })),
  ];
  const privacyVersion = texts["host-privacy"][0]!.version;
  // Versioned, like the guest texts: the text the bot read is the text the link shows.
  const privacyPage = `${urls.business}/legal/host-privacy/v/${privacyVersion}`;
  const privacy = chunksOf(
    HOST_PRIVACY_TITLE,
    textOf(texts, "host-privacy", privacyVersion),
    HOST_PRIVACY_TITLE,
    (anchor) => (anchor ? `${privacyPage}#${anchor}` : privacyPage),
    privacyVersion,
  );
  return [...docs, ...agreement, ...privacy];
}

/** `terms`: the version of the Terms to give, null for none; the current one when left out. */
export function guestChunks(urls: KnowledgeUrls, texts: LegalTexts, terms?: string | null): KnowledgeChunk[] {
  return (
    [
      ["terms", "Terms of Service"],
      ["privacy", "Privacy Policy"],
    ] as const
  ).flatMap(([slug, name]) => {
    const version = slug === "terms" && terms !== undefined ? terms : texts[slug][0]!.version;
    if (version === null) return [];
    // The versioned URL: the text the bot read is the text the link shows,
    // even after a newer version is published.
    const page = `${urls.web}/legal/en/${slug}/v/${version}`;
    const chunks = chunksOf(name, textOf(texts, slug, version), name, (anchor) => (anchor ? `${page}#${anchor}` : page), version);
    return slug === "terms" ? chunks.map((chunk) => ({ ...chunk, perBooking: true as const })) : chunks;
  });
}

export type Knowledge = { guest: KnowledgeIndex; host: KnowledgeIndex; texts: LegalTexts };

/** Index every source. Throws if one is missing or empty. `texts`: the legal texts, from the repository when left out. */
export function loadKnowledge(urls: KnowledgeUrls, root: string = REPO_ROOT, texts: LegalTexts = repoLegalTexts(root)): Knowledge {
  const guest = guestChunks(urls, texts);
  const host = hostChunks(root, urls, texts);
  if (guest.length === 0 || host.length === 0) {
    throw new Error(`Support knowledge is empty (guest ${guest.length}, host ${host.length} passages)`);
  }
  return { guest: new KnowledgeIndex(guest), host: new KnowledgeIndex(host), texts };
}
