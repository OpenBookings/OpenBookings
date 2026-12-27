import { SELF_HOSTED } from "@openbookings/site-config";
import { searchLocalCities } from "@/lib/search/local-cities";

export const dynamic = "force-dynamic";

/** Cities for the destination box of a self-hosted site; openbookings.co asks Algolia. */
export function GET(request: Request) {
  if (!SELF_HOSTED) return new Response(null, { status: 404 });
  const hits = searchLocalCities(new URL(request.url).searchParams.get("q") ?? "");
  return Response.json({ hits }, { headers: { "Cache-Control": "public, max-age=86400" } });
}
