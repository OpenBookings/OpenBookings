import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_TITLE, HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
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
 * The self-hosting docs are for people running their own install and are not
 * support material for either.
 *
 * The files are read from the repository at startup, not copied into the bot:
 * a copy would go stale silently, because CI only runs a package's tests when
 * that package changes. The Docker image copies these folders in, and CI
 * rebuilds the bot's image when they change (.github/workflows/ci.yml).
 *
 * Every text here is checked against the code's constants by its own tests
 * (apps/docs/lib/claims.test.ts, apps/web/lib/legal/*.test.ts,
 * apps/business/lib/legal/host-agreement.test.ts and host-privacy.test.ts),
 * which is what makes it safe
 * for the bot to repeat.
 */

/** The repository root: src/knowledge → src → support-bot → apps → root. */
export const REPO_ROOT = resolve(import.meta.dir, "../../../..");

export const KNOWLEDGE_PATHS = {
  businessDocs: "apps/docs/content/docs/business",
  legalRegistry: "apps/web/lib/legal/documents.ts",
  guestLegal: "apps/web/content/legal",
  hostAgreement: "apps/business/content/legal/host-agreement",
  hostPrivacy: "apps/business/content/legal/host-privacy",
} as const;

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
): KnowledgeChunk[] {
  const page = parseMdx(text, fallbackTitle);
  return page.sections.flatMap((s) => {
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

/**
 * The version a legal document is served at now, read from the web app's
 * registry (`currentVersion` next to its slug). Throws rather than guess: an
 * old version quoted as current is exactly the false information this tool
 * must not produce.
 */
export function currentLegalVersion(registrySource: string, slug: "terms" | "privacy"): string {
  const m = new RegExp(`slug:\\s*"${slug}"[\\s\\S]*?currentVersion:\\s*"([^"]+)"`).exec(registrySource);
  if (!m) throw new Error(`No currentVersion for "${slug}" in ${KNOWLEDGE_PATHS.legalRegistry}`);
  return m[1]!;
}

export function hostChunks(root: string, urls: KnowledgeUrls): KnowledgeChunk[] {
  const docsDir = join(root, KNOWLEDGE_PATHS.businessDocs);
  const docs = mdxFiles(docsDir).flatMap((file) => {
    // business/getting-paid/index.mdx → /business/getting-paid
    const page = `/business/${relative(docsDir, file)}`.replace(/\.mdx$/, "").replace(/\/index$/, "");
    const chunks = chunksOf(
      "Help docs",
      readFileSync(file, "utf8"),
      page,
      (anchor) => `${urls.docs}${page}${anchor ? `#${anchor}` : ""}`,
      null,
    );
    return page === CHANNEL_MANAGER_PAGES || page.startsWith(`${CHANNEL_MANAGER_PAGES}/`)
      ? chunks.map((chunk) => ({ ...chunk, topicWords: CHANNEL_MANAGER_WORDS }))
      : chunks;
  });
  const agreementFile = join(root, KNOWLEDGE_PATHS.hostAgreement, HOST_AGREEMENT_VERSION, "en.mdx");
  const agreement = chunksOf(
    "Host Agreement",
    readFileSync(agreementFile, "utf8"),
    "Host Agreement",
    // The agreement's headings carry their section numbers; the page has no
    // stable anchors, so the link is the version's page and the title names
    // the section.
    () => `${urls.business}/legal/host-agreement/v/${HOST_AGREEMENT_VERSION}`,
    HOST_AGREEMENT_VERSION,
  );
  const privacyFile = join(root, KNOWLEDGE_PATHS.hostPrivacy, HOST_PRIVACY_VERSION, "en.mdx");
  // Versioned, like the guest texts: the text the bot read is the text the link shows.
  const privacyPage = `${urls.business}/legal/host-privacy/v/${HOST_PRIVACY_VERSION}`;
  const privacy = chunksOf(
    HOST_PRIVACY_TITLE,
    readFileSync(privacyFile, "utf8"),
    HOST_PRIVACY_TITLE,
    (anchor) => (anchor ? `${privacyPage}#${anchor}` : privacyPage),
    HOST_PRIVACY_VERSION,
  );
  return [...docs, ...agreement, ...privacy];
}

export function guestChunks(root: string, urls: KnowledgeUrls): KnowledgeChunk[] {
  const registry = readFileSync(join(root, KNOWLEDGE_PATHS.legalRegistry), "utf8");
  return (
    [
      ["terms", "Terms of Service"],
      ["privacy", "Privacy Policy"],
    ] as const
  ).flatMap(([slug, name]) => {
    const version = currentLegalVersion(registry, slug);
    const file = join(root, KNOWLEDGE_PATHS.guestLegal, slug, version, "en.mdx");
    // The versioned URL: the text the bot read is the text the link shows,
    // even after a newer version is published.
    const page = `${urls.web}/legal/en/${slug}/v/${version}`;
    return chunksOf(name, readFileSync(file, "utf8"), name, (anchor) => (anchor ? `${page}#${anchor}` : page), version);
  });
}

export type Knowledge = { guest: KnowledgeIndex; host: KnowledgeIndex };

/** Read and index every source. Throws if a source is missing or empty. */
export function loadKnowledge(urls: KnowledgeUrls, root: string = REPO_ROOT): Knowledge {
  const guest = guestChunks(root, urls);
  const host = hostChunks(root, urls);
  if (guest.length === 0 || host.length === 0) {
    throw new Error(`Support knowledge is empty (guest ${guest.length}, host ${host.length} passages)`);
  }
  return { guest: new KnowledgeIndex(guest), host: new KnowledgeIndex(host) };
}
