import { composeMail, getEmailClient, Para, sender, Small, type ActionMail } from "@openbookings/mailing";

const NOT_YOU = <Small>{"Didn't ask for this? Ignore this email and nothing changes. Worried? Email us."}</Small>;

/** Sent to the CURRENT address: confirm the move before anything changes. */
export function emailChangeConfirmation(newEmail: string, url: string): Promise<ActionMail> {
  return composeMail({
    subject: "Confirm your new email address",
    preheader: "Confirm the change to your sign-in email.",
    headline: "change-email",
    facts: [
      <>
        Sign in with <strong>{newEmail}</strong> from now on.
      </>,
    ],
    button: { href: url, label: "Confirm the change" },
    details: (
      <>
        <Para>{"Next, we'll send a link to the new address."}</Para>
        {NOT_YOU}
      </>
    ),
  });
}

/** Sent to the NEW address, second step of a change. */
export function newEmailVerification(url: string): Promise<ActionMail> {
  return composeMail({
    subject: "Verify your email address",
    preheader: "One click and this address is your sign-in email.",
    headline: "verify-email",
    facts: ["Use this address to sign in."],
    button: { href: url, label: "Verify this address" },
    details: NOT_YOU,
  });
}

export function deleteAccountConfirmation(url: string): Promise<ActionMail> {
  return composeMail({
    subject: "Confirm you want to delete your account",
    preheader: "Your account is deleted only after you confirm.",
    headline: "delete-account",
    facts: ["This can't be undone."],
    button: { href: url, label: "Delete my account" },
    details: (
      <>
        <Para>
          This removes your profile, passkeys and sign-ins. Booking records stay for seven years because Dutch tax law requires it.
        </Para>
        {NOT_YOU}
      </>
    ),
  });
}

export function passkeyAdded(name: string, securityUrl: string): Promise<ActionMail> {
  return composeMail({
    subject: "A passkey was added to your account",
    preheader: "You can now sign in with this passkey.",
    headline: "passkey-added",
    facts: [
      <>
        <strong>{name}</strong> can now sign in.
      </>,
    ],
    button: { href: securityUrl, label: "Review your passkeys" },
    details: <Para>{"Wasn't you? Remove the passkey and sign out other sessions, then email us."}</Para>,
  });
}

const PROVIDER_NAMES = { google: "Google", apple: "Apple" } as const;

/** Google or Apple was added to an account that already existed (packages/auth social-linking.ts). */
export function signInMethodAdded(provider: keyof typeof PROVIDER_NAMES, securityUrl: string): Promise<ActionMail> {
  const name = PROVIDER_NAMES[provider];
  return composeMail({
    subject: `You can now sign in with ${name}`,
    preheader: `${name} was added to your account.`,
    headline: "sign-in-added",
    facts: [`You can now sign in with ${name}.`],
    button: { href: securityUrl, label: "Review how you sign in" },
    details: <Para>{"Wasn't you? Sign out other sessions, then email us."}</Para>,
  });
}

export async function sendAccountMail(to: string, mail: Promise<ActionMail>): Promise<void> {
  const { subject, html } = await mail;
  await getEmailClient().from(sender("security")).to(to).subject(subject).html(html).send();
}
