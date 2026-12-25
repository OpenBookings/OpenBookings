import { MAGIC_LINK_EXPIRES_IN_MINUTES } from "@openbookings/auth/magic-link-confirm";
import { getEmailClient, sender, signInLinkMail } from "@openbookings/mailing";

export async function sendMagicLink(email: string, url: string, _firstName?: string) {
  const { subject, html } = await signInLinkMail({ url, email, expiresInMinutes: MAGIC_LINK_EXPIRES_IN_MINUTES });
  await getEmailClient().from(sender("magic")).to(email).subject(subject).html(html).send();
}
