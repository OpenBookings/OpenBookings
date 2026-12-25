import sizes from "./headline-sizes.json";

/** `colour` is for something to celebrate, `night` for everything else. */
export type Look = "colour" | "night";

/** The background a headline is drawn on, which is also the email's own background. */
export const BACKGROUND: Record<Look, string> = { colour: "#6d2236", night: "#12141f" };
export const CREAM = "#f4efe6";

/**
 * Every headline an email can open with. Gmail can't load our font, so a
 * headline is sent as a picture: it never holds a name or a number. After a
 * change here, run `bun run headlines` and put the new pictures on the CDN.
 */
export const HEADLINES = {
  "booking-confirmed": { text: "Pack your\nbags.", look: "colour" },
  "new-booking": { text: "You’ve got\nguests.", look: "colour" },
  "booking-cancelled": { text: "Booking\ncancelled.", look: "night" },
  "rooms-cancelled": { text: "Rooms\ncancelled.", look: "night" },
  oversold: { text: "Rooms just\ntaken.", look: "night" },
  "refund-sent": { text: "Refund on\nits way.", look: "night" },
  "refund-delayed": { text: "Refund\ndelayed.", look: "night" },
  "delivery-failed": { text: "Didn’t get\nthrough.", look: "night" },
  "sign-in": { text: "Come on in.", look: "night" },
  "verify-email": { text: "One last\nstep.", look: "night" },
  "change-email": { text: "New email?", look: "night" },
  "delete-account": { text: "Delete your\naccount?", look: "night" },
  "passkey-added": { text: "Passkey\nadded.", look: "night" },
  "sign-in-added": { text: "Sign-in\nadded.", look: "night" },
  "new-sign-in": { text: "Was this you?", look: "night" },
  "join-team": { text: "Join the\nteam.", look: "night" },
  "payout-changed": { text: "Payout\nchange.", look: "night" },
  "agreement-request": { text: "Read and\naccept.", look: "night" },
  "agreement-accepted": { text: "Accepted.", look: "night" },
  "agreement-copy": { text: "Your copy.", look: "night" },
  invoice: { text: "Your invoice.", look: "night" },
  "credit-note": { text: "Your credit\nnote.", look: "night" },
  "review-invitation": { text: "Sleep well?", look: "night" },
  "review-reminder": { text: "Still time.", look: "night" },
  "review-posted": { text: "Thank you.", look: "night" },
  "review-replied": { text: "They replied.", look: "night" },
  "not-arrived": { text: "Did they\narrive?", look: "night" },
  "review-removed": { text: "Review\nremoved.", look: "night" },
  "reply-removed": { text: "Reply\nremoved.", look: "night" },
  "partly-removed": { text: "Partly\nremoved.", look: "night" },
  "being-checked": { text: "Being\nchecked.", look: "night" },
  restored: { text: "It’s back.", look: "night" },
  "report-received": { text: "Report\nreceived.", look: "night" },
  "report-closed": { text: "Report\nclosed.", look: "night" },
  "report-removed": { text: "Removed.", look: "night" },
  "report-kept": { text: "It stays.", look: "night" },
} as const satisfies Record<string, { text: string; look: Look }>;

export type HeadlineId = keyof typeof HEADLINES;

/** Goes up when a published picture changes: emails already sent keep the old link. */
export const PICTURE_VERSION = "v1";

export type HeadlinePicture = { src: string; alt: string; width: number; height: number; lines: 1 | 2 };

export function headlinePicture(id: HeadlineId): HeadlinePicture {
  const { text, width, height } = sizes[id];
  return {
    src: `https://cdn.openbookings.co/Public/email/${id}-${PICTURE_VERSION}.png`,
    alt: text.replace("\n", " "),
    width,
    height,
    lines: text.includes("\n") ? 2 : 1,
  };
}
