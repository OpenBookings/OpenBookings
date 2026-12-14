import type { PolicyStep } from '@openbookings/pricing';
import { formatCents } from '@openbookings/pricing/money';
import { payAtPropertyNoun } from './party';

/** Under this much time left the hold label counts down in minutes. */
const URGENT_MS = 120_000;

/**
 * The hold label: in the phone header, and the payment card's on a wide screen. `format` turns the expiry into a
 * clock time, injected so tests don't depend on the time zone.
 */
export function holdLabel(
  expiresAt: number,
  now: number,
  format: (ms: number) => string,
): { text: string; urgent: boolean } {
  const left = expiresAt - now;
  if (left > URGENT_MS) return { text: `Held until ${format(expiresAt)}`, urgent: false };
  return { text: `${Math.max(1, Math.ceil(left / 60_000))} min left`, urgent: true };
}

/** The cancellation line beside Pay (and in the phone's bottom bar), from each distinct set of terms. */
export function payReassurance(steps: PolicyStep[][]): { tone: 'free' | 'neutral'; text: string } {
  const frees = steps.map((s) => s.find((step) => step.kind === 'free'));
  if (steps.length > 0 && frees.every((f) => f?.until && f.deadlineLabel)) {
    const earliest = frees.reduce((a, b) => (Date.parse(b!.until!) < Date.parse(a!.until!) ? b : a));
    return { tone: 'free', text: `Free cancellation until ${earliest!.deadlineLabel}` };
  }
  if (steps.length > 0 && steps.every((s) => s.some((step) => step.kind === 'non_refundable'))) {
    return { tone: 'neutral', text: 'Non-refundable' };
  }
  if (steps.length > 0 && frees.every((f) => !f)) return { tone: 'neutral', text: 'No free cancellation' };
  return { tone: 'neutral', text: 'Cancellation terms differ per room' };
}

/** "+ €75.00 at the property for the extra bed": display only, never part of the charge. */
export function payAtPropertyLine(rooms: { payAtPropertyCents: number; cots: number; extraBeds: number }[]): string | null {
  const noun = payAtPropertyNoun(rooms);
  if (!noun) return null;
  const totalCents = rooms.reduce((n, r) => n + r.payAtPropertyCents, 0);
  return `+ ${formatCents(totalCents, { whole: 'always-decimals' })} at the property for the ${noun.text}`;
}

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The first sentence of the Non-refundable tick. One room, or every room on a
 * Non-refundable rate, needs no names; otherwise the tick names the rooms it is
 * about, so a guest booking a flexible room beside them knows which is which.
 */
export function nonRefundableConsent(
  cancellations: { steps: PolicyStep[]; roomNames: string[] }[],
  roomCount: number,
): string {
  const rooms = cancellations
    .filter((c) => c.steps.some((step) => step.kind === 'non_refundable'))
    .flatMap((c) => c.roomNames);
  if (roomCount <= 1 || rooms.length === 0) return 'I understand this rate is non-refundable.';
  if (rooms.length >= roomCount) return 'I understand these rates are non-refundable.';
  const names = listNames([...new Set(rooms)]);
  return rooms.length === 1
    ? `I understand the ${names} rate is non-refundable.`
    : `I understand the ${names} rates are non-refundable.`;
}
