import { escapeHtml, getEmailClient, loadTemplate, sender } from "@openbookings/mailing";
import type { HostInvitationEmail } from "@openbookings/auth/host";
import { trackMail } from "@openbookings/mailing/tracking";
import { roleLabel } from "@openbookings/authz/role-guide";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE } from "@openbookings/authz/host-privacy";

const APP_URL = (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/$/, "");

/** Where an invitation is opened. Signing in first is handled by the proxy. */
export function invitationUrl(invitationId: string, appUrl: string = APP_URL): string {
  return `${appUrl}/invite/${encodeURIComponent(invitationId)}`;
}

const expiry = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * Subject and body of an invitation. Pure, so it can be tested. The names
 * come from people (the inviter's name, the organisation's name), so they
 * are escaped before going into the HTML slots.
 */
export function renderInvitation(invite: HostInvitationEmail, appUrl: string = APP_URL) {
  const org = escapeHtml(invite.organizationName);
  const inviter = escapeHtml(invite.inviterName);
  const role = escapeHtml(roleLabel(invite.role));
  const subject = `${invite.inviterName} invited you to ${invite.organizationName} on OpenBookings`;
  const html = loadTemplate(
    "account-action",
    {
      subject,
      preheader: `Join ${invite.organizationName} as ${roleLabel(invite.role)}.`,
      eyebrow: "Team invitation",
      headline: `Join ${org}.`,
      body: `${inviter} invited you to join <strong>${org}</strong> on OpenBookings as <strong>${role}</strong>. Sign in with this email address (${escapeHtml(invite.email)}) to accept.`,
      ctaUrl: invitationUrl(invite.invitationId, appUrl),
      ctaLabel: "View invitation →",
      // The invitee may have no account yet: this is where they learn what we
      // keep about them (GDPR art. 14).
      footnote: `The invitation is open until ${expiry.format(invite.expiresAt)}. Not expecting it? Ignore this email and nothing happens. What we keep about you, and why: <a href="${escapeHtml(`${appUrl}${HOST_PRIVACY_PATH}`)}" style="color:#AAAAAA;text-decoration:underline;">${HOST_PRIVACY_TITLE}</a>.`,
      details: "",
    },
    { htmlSlots: ["headline", "body", "footnote"] },
  );
  return { subject, html };
}

export async function sendInvitationEmail(
  invite: HostInvitationEmail,
  deps: { track?: typeof trackMail; getClient?: typeof getEmailClient } = {},
): Promise<void> {
  const track = deps.track ?? trackMail;
  const getClient = deps.getClient ?? getEmailClient;
  const { subject, html } = renderInvitation(invite);
  const tracked = await track({ kind: "team_invitation", to: invite.email, html });
  await getClient().from(sender("roy")).to(invite.email).subject(subject).html(tracked.html).send();
  await tracked.onSent();
}
