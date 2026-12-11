import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PayoutReceipt } from "./payout-receipt";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the example payout", () => {
  test("four amounts, from examplePayout and the commission label", () => {
    const shown = text(renderToStaticMarkup(<PayoutReceipt />));
    expect(shown).toContain("Example booking");
    expect(shown).toContain("Guest pays €360.00");
    expect(shown).toContain("OpenBookings · 4.5% −€16.20");
    expect(shown).toContain("Stripe fee −€5.65");
    expect(shown).toContain("You receive €338.15");
  });

  test("a plain receipt: no link, no switch", () => {
    const html = renderToStaticMarkup(<PayoutReceipt />);
    expect(html).not.toContain("<a");
    expect(html).not.toContain("<button");
    expect(html).not.toContain('role="switch"');
  });
});
