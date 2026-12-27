/** @jsxImportSource react */
import { BRAND_NAME } from "@openbookings/site-config";
import { composeMail, type ActionMail } from "./compose";
import { Small } from "./layout";

/** The sign-in link, for guests and hosts alike. `expiresInMinutes`: MAGIC_LINK_EXPIRES_IN_MINUTES (@openbookings/auth). */
export function signInLinkMail(i: { url: string; email: string; expiresInMinutes: number }): Promise<ActionMail> {
  return composeMail({
    subject: `Your sign-in link for ${BRAND_NAME}`,
    preheader: `Works once, for ${i.expiresInMinutes} minutes.`,
    headline: "sign-in",
    facts: [`Works once, for ${i.expiresInMinutes} minutes`],
    button: { href: i.url, label: "Sign in" },
    details: (
      <>
        <Small>For {i.email}. Not you? Ignore this.</Small>
        <Small>
          Or copy this link:
          <br />
          {i.url}
        </Small>
      </>
    ),
  });
}
