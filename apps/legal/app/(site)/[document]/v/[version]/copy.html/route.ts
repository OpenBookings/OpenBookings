import { BUSINESS_URL } from "@openbookings/site-config";
import { copyOf, findPublished } from "@/lib/published";

type Context = { params: Promise<{ document: string; version: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { document, version } = await params;
  const found = await findPublished(document, version);
  if (!found) return new Response("Not found", { status: 404 });
  return new Response(copyOf(found), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors ${BUSINESS_URL}; base-uri 'none'; form-action 'none'`,
      "x-robots-tag": "noindex",
    },
  });
}
