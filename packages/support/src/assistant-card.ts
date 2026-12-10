/**
 * A fixed message the assistant posts in place of an answer of his own, with
 * buttons the support panel draws under it. The bot posts the card's text
 * with its code in `content_attributes`; the panel draws the text and buttons
 * from the code, so the wording ships with the app and the model never
 * writes it. Same pattern as the hand-off line (`./handoff-reason`).
 *
 * Safe for client components: no environment, no network.
 */
export const ASSISTANT_CARDS = [
  /**
   * Payouts live in the host's own Stripe account (direct charges): amounts,
   * timing, transactions and the bank account. The assistant can't see them,
   * so he points there, and the host can still ask for a person.
   */
  "stripe_payouts",
] as const;

export type AssistantCard = (typeof ASSISTANT_CARDS)[number];

export type AssistantCardCopy = {
  /** Roy's message. */
  message: string;
  /** The question above the buttons. */
  question: string;
  /** Hands the ticket to the support team. */
  personButton: string;
  /** Resolves the ticket. */
  closeButton: string;
};

export const ASSISTANT_CARD_COPY: Record<AssistantCard, AssistantCardCopy> = {
  stripe_payouts: {
    message: "Payouts are handled in Stripe. To see amounts and transactions, look there.",
    question: "Still got a question about payouts?",
    personButton: "Speak to a person",
    closeButton: "Close ticket",
  },
};

/** The key in a message's `content_attributes` that marks a card. */
export const CARD_ATTRIBUTE = "openbookings_card";

/** `content_attributes` for a card message. */
export function cardAttributes(card: AssistantCard): Record<string, unknown> {
  return { [CARD_ATTRIBUTE]: { card } };
}

/** Text of a card message: what the team sees in Chatwoot, and the fallback anywhere the marker is lost. */
export function cardText(card: AssistantCard): string {
  const copy = ASSISTANT_CARD_COPY[card];
  return `${copy.message} ${copy.question}`;
}

/**
 * The card a message carries, or null for an ordinary message or a card
 * code this app doesn't know (a newer bot): that one shows as plain text.
 */
export function readCard(contentAttributes: unknown): AssistantCard | null {
  if (!contentAttributes || typeof contentAttributes !== "object") return null;
  const marker = (contentAttributes as Record<string, unknown>)[CARD_ATTRIBUTE];
  if (!marker || typeof marker !== "object") return null;
  const card = (marker as { card?: unknown }).card;
  return (ASSISTANT_CARDS as readonly unknown[]).includes(card) ? (card as AssistantCard) : null;
}
