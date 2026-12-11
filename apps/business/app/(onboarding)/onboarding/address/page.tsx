import { redirect } from "next/navigation";

/**
 * A step of the old wizard (before 2026-12). Bookmarks and open tabs land
 * here; /onboarding sends the host to the step their saved data calls for.
 */
export default function OldStepPage() {
  redirect("/onboarding");
}
