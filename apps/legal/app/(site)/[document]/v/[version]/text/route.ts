import { toMarkdown } from "@/lib/editor";
import { DOCUMENT_TITLES, findPublished } from "@/lib/published";

type Context = { params: Promise<{ document: string; version: string }> };

/** The text for programs: the support bot searches it. */
export async function GET(_request: Request, { params }: Context) {
  const { document, version } = await params;
  const found = await findPublished(document, version);
  if (!found) return new Response("Not found", { status: 404 });
  return new Response(`# ${DOCUMENT_TITLES[found.document]}\n\n${await toMarkdown(found.text)}\n`, {
    headers: { "content-type": "text/markdown; charset=utf-8", "x-robots-tag": "noindex" },
  });
}
