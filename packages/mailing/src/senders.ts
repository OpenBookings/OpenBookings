import { BRAND_NAME, SELF_HOSTED } from "@openbookings/site-config";

/**
 * Who each OpenBookings email comes from. Every send picks a role; the name
 * and mailbox for that role live here and nowhere else.
 *
 * Replies to every mailbox are read, so none of them says "do not reply".
 * `EMAIL_DOMAIN` swaps the domain (for a self-hosted install or a test
 * domain); the names stay. `EMAIL_FROM_ADDRESS` puts every role on one
 * address, for a mail server that only sends from the account it signs in as.
 */
const SENDERS = {
  /** Sign-in links. */
  magic: { name: SELF_HOSTED ? BRAND_NAME : "OB Magic", mailbox: "magic" },
  /** Account safety: email changes, passkeys, new sign-ins, payout changes, account deletion. */
  security: { name: `${BRAND_NAME} Security`, mailbox: "security" },
  /** Stays: confirmations, cancellations, refunds, and the host's reservation notices. */
  bookings: { name: `${BRAND_NAME} Bookings`, mailbox: "bookings" },
  /** The personal ones: review requests and replies, team invitations. */
  roy: { name: SELF_HOSTED ? BRAND_NAME : `Roy at ${BRAND_NAME}`, mailbox: "roy" },
  /** Commission invoices and credit notes. */
  billing: { name: `${BRAND_NAME} Billing`, mailbox: "billing" },
  /** Replies on host support tickets. */
  support: { name: `${BRAND_NAME} Support`, mailbox: "support" },
  /** Copies of accepted agreements and requests to accept one. Never tracked: they are records. */
  legal: { name: `${BRAND_NAME} Legal`, mailbox: "legal" },
  /** Internal reports nobody outside OpenBookings sees. */
  noreply: { name: "no-reply", mailbox: "noreply" },
} as const;

export type SenderRole = keyof typeof SENDERS;

const DEFAULT_DOMAIN = "openbookings.co";

/** The `From` header for a role, e.g. `OB Magic <magic@openbookings.co>`. */
export function sender(role: SenderRole): string {
  const { name, mailbox } = SENDERS[role];
  const address = process.env.EMAIL_FROM_ADDRESS?.trim();
  if (address) return `${name} <${address}>`;
  const domain = process.env.EMAIL_DOMAIN?.trim() || DEFAULT_DOMAIN;
  return `${name} <${mailbox}@${domain}>`;
}
