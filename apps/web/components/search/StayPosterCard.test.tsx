import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StayPosterCard } from "./StayPosterCard";
import type { StayAvailability, StayPosterData } from "./stay-poster-data";

const stay = (availability: StayAvailability): StayPosterData => ({
  id: "s1",
  name: "Hotel Lago",
  slug: "hotel-lago",
  location: "Como, IT",
  distanceKm: null,
  refundable: true,
  highlights: [],
  cover: null,
  availability,
});

const render = (availability: StayAvailability, onSelectDates?: () => void) =>
  renderToStaticMarkup(
    <StayPosterCard stay={stay(availability)} priceMode="total" href="/p/hotel-lago" onSelectDates={onSelectDates} />,
  );

/** The link's own markup, from `<a` to `</a>`. */
const link = (html: string) => html.slice(html.indexOf("<a"), html.indexOf("</a>") + 4);

describe("StayPosterCard", () => {
  test("an undated card's Select dates is a button, outside the link to the hotel", () => {
    const html = render({ status: "undated" }, () => {});
    expect(html).toMatch(/<button type="button"[^>]*>Select dates<\/button>/);
    expect(link(html)).not.toContain("<button");
    expect(link(html)).toContain('href="/p/hotel-lago"');
  });

  test("without a handler, Select dates stays a label", () => {
    const html = render({ status: "undated" });
    expect(html).not.toContain("<button");
    expect(html).toContain(">Select dates</span>");
  });

  test("a dated card has no button: the whole card is the link", () => {
    const html = render({ status: "available", nights: 2, totalCents: 40000 }, () => {});
    expect(html).not.toContain("<button");
    expect(html).toContain(">View</span>");
  });

  test("an unavailable card keeps its Dates label", () => {
    const html = render({ status: "unavailable" }, () => {});
    expect(html).not.toContain("<button");
    expect(html).toContain(">Dates</span>");
  });
});
