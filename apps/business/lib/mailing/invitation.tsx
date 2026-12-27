import { BRAND_NAME } from "@openbookings/site-config";
import { composeMail, getEmailClient, MailLink, Para, sender, Small, type ActionMail } from "@openbookings/mailing";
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

/** Subject and body of an invitation. Sends nothing, so it can be tested. */
export function renderInvitation(invite: HostInvitationEmail, appUrl: string = APP_URL): Promise<ActionMail> {
  const role = roleLabel(invite.role);
  return composeMail({
    subject: `${invite.inviterName} invited you to ${invite.organizationName} on ${BRAND_NAME}`,
    preheader: `Join ${invite.organizationName} as ${role}.`,
    headline: "join-team",
    facts: [
      <>
        {invite.inviterName} invited you to <strong>{invite.organizationName}</strong>
        <br />
        as {role}
      </>,
    ],
    button: { href: invitationUrl(invite.invitationId, appUrl), label: "View invitation" },
    details: (
      <>
        <Para>
          Sign in with {invite.email} to accept. Open until {expiry.format(invite.expiresAt)}.
        </Para>
        <Small>Not expecting it? Ignore this email and nothing happens.</Small>
        {/* The invitee may have no account yet: this is where they learn what we keep about them (GDPR art. 14). */}
        <Small>
          What we keep about you, and why: <MailLink href={`${appUrl}${HOST_PRIVACY_PATH}`}>{HOST_PRIVACY_TITLE}</MailLink>
        </Small>
      </>
    ),
  });
}

export async function sendInvitationEmail(
  invite: HostInvitationEmail,
  deps: { track?: typeof trackMail; getClient?: typeof getEmailClient } = {},
): Promise<void> {
  const track = deps.track ?? trackMail;
  const getClient = deps.getClient ?? getEmailClient;
  const { subject, html } = await renderInvitation(invite);
  const tracked = await track({ kind: "team_invitation", to: invite.email, html });
  await getClient().from(sender("roy")).to(invite.email).subject(subject).html(tracked.html).send();
  await tracked.onSent();
}
