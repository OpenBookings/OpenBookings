/**
 * Ticket categories for host support. Product copy, shared by the topic
 * tiles (browser) and ticket creation (server, which validates against it).
 *
 * The list is the handoff's proposal and still an open question; changing it
 * here changes the intake, titles and the Chatwoot `category` attribute.
 * Existing tickets keep the id they were created with, so remove an id only
 * together with a fallback in `categoryLabel`.
 */

export type LinkedKind = "booking" | "listing";

export type SupportCategory = {
  id: string;
  /** One word, under the topic's icon and on its tag. */
  label: string;
  /** What helps us answer: the grey text in the empty message box. */
  hint: string;
  /** Which item the composer offers to tag, if any. */
  linked: LinkedKind | null;
  /**
   * Attach the PostHog session replay URL to the conversation. `note` says so
   * under the message box (a recording is only made with analytics consent).
   */
  attachReplay?: true;
  note?: string;
};

export const SUPPORT_CATEGORIES: readonly SupportCategory[] = [
  {
    id: "bookings",
    label: "Booking",
    hint: "Tag the booking, or mention the guest name and stay dates.",
    linked: "booking",
  },
  {
    id: "payments",
    label: "Payment",
    hint: "Tag the booking and tell us the amount you expected.",
    linked: "booking",
  },
  {
    id: "availability",
    label: "Rates",
    hint: "Which rooms and dates look wrong in your calendar or rates?",
    linked: null,
  },
  {
    id: "listing",
    label: "Listing",
    hint: "Which page or field would you like to change or fix?",
    linked: "listing",
  },
  {
    id: "account",
    label: "Account",
    hint: "Who needs access, or what do you see when signing in?",
    linked: null,
  },
  {
    id: "broken",
    label: "Bug",
    hint: "What did you click, and what did you expect?",
    linked: null,
    attachReplay: true,
    note: "We add a recording of this session, if you allowed analytics cookies.",
  },
  {
    id: "other",
    label: "Other",
    hint: "How can we help?",
    linked: null,
  },
];

export function findCategory(id: string | null | undefined): SupportCategory | undefined {
  return SUPPORT_CATEGORIES.find((category) => category.id === id);
}

export function categoryLabel(id: string): string {
  return findCategory(id)?.label ?? "Support request";
}

export const SUPPORT_MESSAGE_MAX = 2000;
