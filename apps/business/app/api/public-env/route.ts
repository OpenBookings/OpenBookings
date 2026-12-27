import { publicEnvValues, SELF_HOSTED } from "@openbookings/site-config";

export const dynamic = "force-dynamic";

/** The public settings of a self-hosted site, for pages their <head> script doesn't run on (packages/site-config). */
export function GET() {
  return SELF_HOSTED ? Response.json(publicEnvValues()) : new Response(null, { status: 404 });
}
