import { RememberPageBackdrop } from "@openbookings/images/react";

/**
 * The search page's background: the photo, blurred under a 70% black layer, so
 * content reads over it without a card behind every line. Fixed, behind
 * everything (DESIGN_SYSTEM.md §3.2 page scaffold).
 *
 * The photo is set in CSS by BACKDROP_SCRIPT (app/layout.tsx), before the
 * first paint. Nothing here reads the request, so cached pages can use it.
 */
export function GlassBackdrop() {
  return (
    <div aria-hidden className="fixed inset-0 bg-black">
      <div className="backdrop-glass absolute inset-0" />
      <div className="absolute inset-0 bg-black/70 backdrop-blur-md" />
      <RememberPageBackdrop />
    </div>
  );
}
