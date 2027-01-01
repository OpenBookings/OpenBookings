/**
 * The wire shape of one consent event, shared by the browser outbox and the
 * route that stores it. Validation lives in consent-schema.ts (server only).
 */
export type ConsentEventType = "granted" | "denied" | "withdrawn" | "linked";

export type ConsentEvent = {
  /** Random id minted on the device; identifies its consent record, not a person. */
  consentId: string;
  eventType: ConsentEventType;
  categories: { analytics: boolean };
  bannerVersion: string;
  /** Minted per event, so a retried request cannot be recorded twice. */
  idempotencyKey: string;
  /** When the choice was made, by the device: it may be sent much later. Only to find the policy it was about. */
  decidedAt?: string;
};

/**
 * Which event a decision is. Declining after having accepted is recorded as a
 * withdrawal, not a plain denial: the two mean different things as evidence.
 */
export function consentEventType(
  next: "accepted" | "declined",
  previous: "accepted" | "declined" | null,
): Exclude<ConsentEventType, "linked"> {
  if (next === "accepted") return "granted";
  return previous === "accepted" ? "withdrawn" : "denied";
}
