import { describe, expect, test } from "bun:test";
import type { RateMeals } from "@openbookings/pricing";
import { extraLabel, groupRates, isPackage, mealsTitle, type GroupableRate } from "./rate-groups";

type Rate = GroupableRate & { price: number | null };

const NONE: RateMeals = { breakfast: false, lunch: false, dinner: false };
const BREAKFAST: RateMeals = { breakfast: true, lunch: false, dinner: false };
const FULL: RateMeals = { breakfast: true, lunch: true, dinner: true };

const rate = (id: string, over: Partial<Rate> = {}): Rate => ({
  id,
  name: id,
  is_refundable: true,
  meals: NONE,
  extras: [],
  other_inclusion: null,
  price: 10000,
  ...over,
});

const group = (rates: Rate[]) => groupRates(rates, (r) => r.price);
const ids = (rates: Rate[]) => group(rates).map((g) => ({ title: g.title, lines: g.lines.map((l) => l.rate.id) }));

describe("groupRates", () => {
  // The dev site's Superior room at Terme di Saturnia, 12–14 Feb, 2 adults.
  const saturnia = [
    rate("nr-room", { name: "Non-refundable room only", is_refundable: false, price: 12720 }),
    rate("nr-breakfast", { name: "Non-refundable", is_refundable: false, meals: BREAKFAST, price: 13780 }),
    rate("flex", { name: "Flexible", price: 19610 }),
    rate("flex-breakfast", { name: "Flex. Incl breakfast", meals: BREAKFAST, price: 21200 }),
    rate("christmas", {
      name: "Christmas Special (All-in)",
      meals: FULL,
      extras: ["spa_access"],
      other_inclusion: "Christmas Eve dinner with champagne",
      price: 31270,
    }),
  ];

  test("rates are grouped by meals, refundable lines first, packages last", () => {
    expect(ids(saturnia)).toEqual([
      { title: "Room only", lines: ["flex", "nr-room"] },
      { title: "Breakfast included", lines: ["flex-breakfast", "nr-breakfast"] },
      { title: "Christmas Special (All-in)", lines: ["christmas"] },
    ]);
  });

  test("a Non-refundable line is compared only with the refundable lines of its own card", () => {
    const [roomOnly, breakfast] = group(saturnia);
    // Not €58.30 against Flexible without breakfast, as the old badge said.
    expect(breakfast.lines[1].lessCents).toBe(21200 - 13780);
    expect(roomOnly.lines[1].lessCents).toBe(19610 - 12720);
    expect(roomOnly.lines[0].lessCents).toBeNull();
  });

  test("a package lists everything it includes and is never compared with a plain room", () => {
    const pkg = group([...saturnia, rate("christmas-nr", { ...saturnia[4], id: "christmas-nr", is_refundable: false, price: 9000 })])
      .find((g) => g.kind === "package");
    expect(pkg?.subtitle).toBe("Package");
    expect(pkg?.inclusions).toEqual(["Breakfast, lunch and dinner", "Spa access", "Christmas Eve dinner with champagne"]);
    // The same package without free cancellation shares its card, and is compared within it only.
    expect(pkg?.lines.map((l) => [l.rate.id, l.lessCents])).toEqual([
      ["christmas", null],
      ["christmas-nr", 31270 - 9000],
    ]);
  });

  test("a package on its own Non-refundable gets no comparison, even next to a cheaper plain room", () => {
    const rates = [rate("flex", { price: 20000 }), rate("pkg", { is_refundable: false, extras: ["parking"], price: 15000 })];
    const pkg = group(rates).find((g) => g.kind === "package");
    expect(pkg?.lines[0].lessCents).toBeNull();
  });

  test("a Non-refundable line that costs the same or more gets no comparison at all", () => {
    for (const price of [19610, 20000]) {
      const [roomOnly] = group([rate("flex", { price: 19610 }), rate("nr", { is_refundable: false, price })]);
      expect(roomOnly.lines[1].lessCents).toBeNull();
    }
  });

  test("it is compared with the cheapest refundable line in its card", () => {
    const [card] = group([
      rate("flex", { price: 20000 }),
      rate("flex-cheap", { price: 18000 }),
      rate("nr", { is_refundable: false, price: 15000 }),
    ]);
    expect(card.lines.find((l) => l.rate.id === "nr")?.lessCents).toBe(3000);
  });

  test("a missing price means no comparison, on either side", () => {
    expect(group([rate("flex", { price: null }), rate("nr", { is_refundable: false, price: 9000 })])[0].lines[1].lessCents).toBeNull();
    expect(group([rate("flex", { price: 10000 }), rate("nr", { is_refundable: false, price: null })])[0].lines[1].lessCents).toBeNull();
  });

  test("a Non-refundable rate with no refundable rate beside it stands on its own", () => {
    const [card] = group([rate("nr", { is_refundable: false, price: 9000 })]);
    expect(card.lines).toEqual([{ rate: expect.objectContaining({ id: "nr" }), label: null, lessCents: null }]);
  });

  test("lines that would read the same get the host's rate name; others don't", () => {
    const [card] = group([
      rate("a", { name: "Breakfast", meals: BREAKFAST }),
      rate("b", { name: "Breakfast with view", meals: BREAKFAST }),
      rate("nr", { name: "Saver", meals: BREAKFAST, is_refundable: false }),
    ]);
    expect(card.lines.map((l) => l.label)).toEqual(["Breakfast", "Breakfast with view", null]);
  });

  test("meal cards come in a fixed order whatever the rates' order", () => {
    const rates = [
      rate("full", { meals: FULL }),
      rate("half", { meals: { breakfast: true, lunch: false, dinner: true } }),
      rate("breakfast", { meals: BREAKFAST }),
      rate("dinner", { meals: { breakfast: false, lunch: false, dinner: true } }),
      rate("none"),
    ];
    expect(group(rates).map((g) => g.title)).toEqual([
      "Room only",
      "Breakfast included",
      "Dinner included",
      "Half board",
      "Full board",
    ]);
  });
});

describe("groupRates with a featured rate", () => {
  const christmas = rate("christmas", {
    name: "Christmas Special (All-in)",
    description: "Three days of full board, Christmas Eve dinner with champagne at midnight, and the thermal pools.",
    meals: FULL,
    extras: ["spa_access"],
    other_inclusion: "Christmas Eve dinner with champagne",
    price: 31270,
  });
  const christmasNr = rate("christmas-nr", { ...christmas, id: "christmas-nr", is_refundable: false, price: 28140 });
  const flex = rate("flex", { name: "Flexible", price: 24000 });
  const nrRoom = rate("nr-room", { name: "Non-refundable room only", is_refundable: false, price: 21600 });
  const featured = (rates: Rate[], featuredId: string | null = "christmas") =>
    groupRates(rates, (r) => r.price, { featuredId });

  test("it opens the room's rates, under its own name, with its description and what it includes", () => {
    const [card, ...rest] = featured([flex, nrRoom, christmas, christmasNr]);
    expect(card).toMatchObject({
      kind: "featured",
      title: "Christmas Special (All-in)",
      description: christmas.description,
      inclusions: ["Breakfast, lunch and dinner", "Spa access", "Christmas Eve dinner with champagne"],
    });
    // Its version without free cancellation joins it; the package card is gone.
    expect(card.lines.map((l) => l.rate.id)).toEqual(["christmas", "christmas-nr"]);
    expect(rest.map((g) => g.title)).toEqual(["Room only"]);
  });

  test("its lines are compared with each other only, as on every card", () => {
    const [card, roomOnly] = featured([flex, nrRoom, christmas, christmasNr]);
    expect(card.lines.map((l) => l.lessCents)).toEqual([null, 31270 - 28140]);
    expect(roomOnly.lines.find((l) => l.rate.id === "nr-room")?.lessCents).toBe(24000 - 21600);
  });

  test("a non-refundable version that costs the same or more claims no saving", () => {
    const [card] = featured([christmas, { ...christmasNr, price: 31270 }]);
    expect(card.lines[1].lessCents).toBeNull();
  });

  test("starring the non-refundable version features the same card, refundable line first", () => {
    const [card] = featured([christmasNr, christmas], "christmas-nr");
    expect(card.kind).toBe("featured");
    expect(card.lines.map((l) => l.rate.id)).toEqual(["christmas", "christmas-nr"]);
  });

  test("a plain rate keeps its name when featured, and leaves its meal card", () => {
    const breakfast = rate("bb", { name: "Winter B&B", meals: BREAKFAST, price: 21200 });
    const groups = featured([flex, breakfast, rate("bb2", { name: "Flex. Incl breakfast", meals: BREAKFAST })], "bb");
    expect(groups.map((g) => [g.kind, g.title])).toEqual([
      ["featured", "Winter B&B"],
      ["meals", "Room only"],
      ["meals", "Breakfast included"],
    ]);
    // Never compared with a cheaper or dearer plain room: it is the host's order, not a deal.
    expect(groups[0].lines[0].lessCents).toBeNull();
  });

  test("a rate with the same name but other inclusions stays in its own card", () => {
    const lighter = rate("christmas-light", { ...christmas, id: "christmas-light", extras: [], is_refundable: false });
    const groups = featured([christmas, lighter]);
    expect(groups.map((g) => g.lines.map((l) => l.rate.id))).toEqual([["christmas"], ["christmas-light"]]);
  });

  test("when the featured rate can't be booked for the stay, there is no featured card; its other version goes home", () => {
    const groups = featured([flex, christmasNr]);
    expect(groups.some((g) => g.kind === "featured")).toBe(false);
    expect(groups.map((g) => [g.kind, g.lines.map((l) => l.rate.id)])).toEqual([
      ["meals", ["flex"]],
      ["package", ["christmas-nr"]],
    ]);
  });

  test("no featured rate: the cards are as before", () => {
    expect(featured([flex, christmas], null).map((g) => g.kind)).toEqual(["meals", "package"]);
  });

  test("a blank description is none", () => {
    expect(featured([{ ...christmas, description: "  " }])[0].description).toBeNull();
  });
});

describe("mealsTitle", () => {
  test("names each set of meals as the listing does", () => {
    expect(mealsTitle(NONE)).toEqual({ title: "Room only", subtitle: "No meals" });
    expect(mealsTitle(BREAKFAST)).toEqual({ title: "Breakfast included", subtitle: null });
    expect(mealsTitle({ breakfast: true, lunch: false, dinner: true })).toEqual({ title: "Half board", subtitle: "Breakfast and dinner" });
    expect(mealsTitle(FULL)).toEqual({ title: "Full board", subtitle: "Breakfast, lunch and dinner" });
    expect(mealsTitle({ breakfast: true, lunch: true, dinner: false }).title).toBe("Breakfast and lunch included");
    expect(mealsTitle({ breakfast: false, lunch: true, dinner: true }).title).toBe("Lunch and dinner included");
  });
});

describe("isPackage", () => {
  test("anything beyond meals makes a package; blank words don't", () => {
    expect(isPackage(rate("a", { meals: FULL }))).toBe(false);
    expect(isPackage(rate("a", { extras: ["parking"] }))).toBe(true);
    expect(isPackage(rate("a", { other_inclusion: "Wine tasting" }))).toBe(true);
    expect(isPackage(rate("a", { other_inclusion: "  " }))).toBe(false);
  });
});

describe("extraLabel", () => {
  test("known extras read as the host's editor shows them; a new key still reads", () => {
    expect(extraLabel("spa_access")).toBe("Spa access");
    expect(extraLabel("boat_trip")).toBe("Boat trip");
  });
});
