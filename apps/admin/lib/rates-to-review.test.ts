import { describe, expect, test } from "bun:test";
import { ratesToReview, type InclusionRow } from "./rates-to-review";

const row = (other_inclusion: string, over: Partial<InclusionRow> = {}): InclusionRow => ({
  rate_plan_id: "rp-1",
  property_id: "p-1",
  property_name: "Terme di Saturnia",
  room_name: "Superior",
  rate_name: "Spa break",
  other_inclusion,
  ...over,
});

describe("ratesToReview", () => {
  test("lists a rate whose words name a tourist service, with the words", () => {
    expect(ratesToReview([row("A 50-minute massage and a guided tour of the vineyard")])).toEqual([
      {
        ratePlanId: "rp-1",
        propertyId: "p-1",
        propertyName: "Terme di Saturnia",
        roomName: "Superior",
        rateName: "Spa break",
        text: "A 50-minute massage and a guided tour of the vineyard",
        words: ["massage", "guided", "tour"],
      },
    ]);
  });

  test("leaves out meals, drinks and the hotel's own facilities", () => {
    expect(ratesToReview([row("A bottle of prosecco on arrival"), row("Access to our pool and sauna")])).toEqual([]);
  });
});
