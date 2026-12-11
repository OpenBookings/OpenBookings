import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CostCalculator } from "./CostCalculator";
import { Mechanism } from "./Mechanism";

/**
 * The homepage's worked example and calculator footnote read Stripe's fee and
 * the example booking from shared constants (onboarding shows the same
 * receipt). These are the numbers the homepage has always shown.
 */
function text(html: string): string {
  // The markup's text: everything outside tags, read character by character
  // rather than by regex, so no half-tag survives.
  let out = "";
  let inTag = false;
  for (const ch of html) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out.replaceAll("&#x27;", "'").replaceAll("&apos;", "'");
}

describe("homepage fees", () => {
  test("the anatomy of a booking", () => {
    const shown = text(renderToStaticMarkup(<Mechanism />));
    expect(shown).toContain("3 nights · €120/night");
    expect(shown).toContain("Guest pays€360.00");
    expect(shown).toContain("· 1.5% + €0.25, charged by Stripe−€5.65");
    expect(shown).toContain("· 4.5%−€16.20");
    expect(shown).toContain("You receive€338.15");
  });

  test("the calculator footnote and its default result", () => {
    const shown = text(renderToStaticMarkup(<CostCalculator />));
    expect(shown).toContain("Stripe processing (1.5% + €0.25 per booking, standard EEA cards)");
    // 120 × 3 × 40 × 12 = €172,800 a year: 6% of it plus €0.25 × 480 bookings.
    expect(shown).toContain("€10,488");
  });
});
