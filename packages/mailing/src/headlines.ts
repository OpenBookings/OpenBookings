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
 * `picture`: there is one in EMAIL_PICTURES_URL. Never on bad news.
 */
export const HEADLINES = {
  "booking-confirmed": { text: "Pack your\nbags.", look: "colour", picture: true },
  "new-booking": { text: "You’ve got\nguests.", look: "colour", picture: true },
  "booking-cancelled": { text: "Booking\ncancelled.", look: "night" },
  "rooms-cancelled": { text: "Rooms\ncancelled.", look: "night" },
  oversold: { text: "Rooms just\ntaken.", look: "night" },
  "refund-sent": { text: "Refund on\nits way.", look: "night" },
  "refund-delayed": { text: "Refund\ndelayed.", look: "night" },
  "delivery-failed": { text: "Didn’t get\nthrough.", look: "night" },
  "sign-in": { text: "Come on in.", look: "night", picture: true },
  "verify-email": { text: "One last\nstep.", look: "night", picture: true },
  "change-email": { text: "New email?", look: "night", picture: true },
  "delete-account": { text: "Delete your\naccount?", look: "night" },
  "passkey-added": { text: "Passkey\nadded.", look: "night", picture: true },
  "sign-in-added": { text: "Sign-in\nadded.", look: "night", picture: true },
  "new-sign-in": { text: "Was this you?", look: "night", picture: true },
  "join-team": { text: "Join the\nteam.", look: "night", picture: true },
  "payout-changed": { text: "Payout\nchange.", look: "night" },
  "agreement-request": { text: "Read and\naccept.", look: "night", picture: true },
  "agreement-accepted": { text: "Accepted.", look: "night", picture: true },
  "terms-changing": { text: "What’s\nchanging.", look: "night", picture: true },
  "terms-unchanged": { text: "Nothing\nchanges.", look: "night", picture: true },
  "agreement-copy": { text: "Your copy.", look: "night", picture: true },
  invoice: { text: "Your invoice.", look: "night", picture: true },
  "credit-note": { text: "Your credit\nnote.", look: "night" },
  "review-invitation": { text: "Sleep well?", look: "night", picture: true },
  "review-reminder": { text: "Still time.", look: "night", picture: true },
  "review-posted": { text: "Thank you.", look: "night", picture: true },
  replied: { text: "They replied.", look: "night", picture: true },
  "ticket-replied": { text: "They replied.", look: "night" },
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
} as const satisfies Record<string, { text: string; look: Look; picture?: true }>;

export type HeadlineId = keyof typeof HEADLINES;

/** Goes up when a published picture changes: emails already sent keep the old link. */
export const PICTURE_VERSION = "v1";

export type HeadlinePicture = { src: string; alt: string; width: number; height: number; lines: 1 | 2 };

export function headlinePicture(id: HeadlineId): HeadlinePicture {
  const { text, width, height } = sizes[id];
  return {
    src: `https://cdn.openbookings.co/Public/email/${id}-${PICTURE_VERSION}.png`,
    alt: text.replaceAll("\n", " "),
    width,
    height,
    lines: text.includes("\n") ? 2 : 1,
  };
}

/**
 * The picture under the button, or null. Only the CDN has the pictures, not
 * this repository: without EMAIL_PICTURES_URL, emails go out without them.
 */
export function pictureUrl(id: HeadlineId): string | null {
  const folder = process.env.EMAIL_PICTURES_URL?.trim().replace(/\/+$/, "");
  return folder && "picture" in HEADLINES[id] ? `${folder}/${id}.jpg` : null;
}
