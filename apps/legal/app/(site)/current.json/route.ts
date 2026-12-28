import { currentLegalFile } from "@/lib/published";

export const dynamic = "force-dynamic";

/** What is in force now and what is coming: the apps and scripts/check-numbers.ts read it. */
export async function GET() {
  return Response.json(await currentLegalFile());
}
