import { describe, expect, test } from "bun:test";
import { ASSISTANT_CARD_COPY, ASSISTANT_CARDS, cardAttributes, cardText, readCard } from "./assistant-card";
import { readHandoff } from "./handoff-reason";

describe("assistant cards", () => {
  test("every card has its copy, and a written marker reads back", () => {
    for (const card of ASSISTANT_CARDS) {
      const copy = ASSISTANT_CARD_COPY[card];
      for (const line of Object.values(copy)) expect(line).toBeTruthy();
      expect(readCard(cardAttributes(card))).toBe(card);
      expect(cardText(card)).toBe(`${copy.message} ${copy.question}`);
    }
  });

  test("the Stripe payouts card says what was agreed", () => {
    expect(ASSISTANT_CARD_COPY.stripe_payouts).toEqual({
      message: "Payouts are handled in Stripe. To see amounts and transactions, look there.",
      question: "Still got a question about payouts?",
      personButton: "Speak to a person",
      closeButton: "Close ticket",
    });
  });

  test("ordinary messages, hand-offs and unknown codes are not cards", () => {
    expect(readCard(null)).toBeNull();
    expect(readCard({})).toBeNull();
    expect(readCard({ openbookings_handoff: { reason: "dispute" } })).toBeNull();
    expect(readCard({ openbookings_card: { card: "<b>x</b>" } })).toBeNull();
    // And a card is never read as a hand-off.
    expect(readHandoff(cardAttributes("stripe_payouts"))).toBeNull();
  });
});
