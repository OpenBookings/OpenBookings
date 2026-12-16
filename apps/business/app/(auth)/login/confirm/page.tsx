import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { ArrowLeftRight } from "lucide-react";
import { MAGIC_LINK_EXPIRES_IN_MINUTES, magicLinkEmail, magicLinkVerifyHref } from "@openbookings/auth/magic-link-confirm";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { ConfirmShell } from "./_components/ConfirmShell";

// The token is in this page's URL: keep it out of Referer headers and search engines.
export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false }, referrer: "no-referrer" };

const BUTTON = "peephole-yes mt-6 h-12 w-full rounded-xl bg-white text-[15px] font-semibold text-black hover:bg-white/90";

/**
 * Where a sign-in link opened from outside the console lands (GHSA-574j): it
 * names the account the link signs in to, and only the button signs in.
 * Opening this page does not use up the link. Looks the same as the guest
 * site's (apps/web/app/auth/confirm).
 */
export default async function ConfirmSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  const [email, session] = await Promise.all([
    magicLinkEmail(auth, token),
    auth.api.getSession({ headers: await headers() }).catch(() => null),
  ]);
  const href = magicLinkVerifyHref(params);

  if (!email || !href) {
    return (
      <ConfirmShell vacant>
        <h1 className="font-serif text-4xl leading-[1.05]">This link has expired</h1>
        <p className="mt-3 text-[15px] text-white/70">Links work once, for {MAGIC_LINK_EXPIRES_IN_MINUTES} minutes.</p>
        <Button asChild className={BUTTON}>
          <Link href="/login">Get a new link</Link>
        </Button>
      </ConfirmShell>
    );
  }

  const signedInAs = session?.user?.email ?? null;
  const otherAccount = signedInAs && signedInAs.toLowerCase() !== email.toLowerCase() ? signedInAs : null;

  return (
    <ConfirmShell>
      <h1 className="font-serif text-4xl leading-[1.05] sm:text-[40px]">Is this you?</h1>
      <p className="mt-4 inline-flex max-w-full items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.07] py-1.5 pr-4 pl-1.5 text-[15px] font-medium">
        <span aria-hidden className="peephole-initial grid size-7 shrink-0 place-items-center rounded-full bg-[#1c1c20] text-[13px] font-semibold">
          {email.charAt(0).toUpperCase()}
        </span>
        <span className="text-left break-all">{email}</span>
      </p>
      {otherAccount ? (
        <p className="mt-3.5 flex items-start justify-center gap-2 text-left text-[13.5px] text-amber-100">
          <ArrowLeftRight aria-hidden className="size-4 shrink-0" />
          <span>
            You&apos;re signed in as <span className="font-medium break-all">{otherAccount}</span>. Continuing signs you out
            of that account.
          </span>
        </p>
      ) : null}
      {/* A plain link, not next/link: no prefetch, and the browser sends it as same-origin. */}
      <Button asChild className={BUTTON}>
        <a href={href}>Yes, sign me in</a>
      </Button>
      <p className="mt-4 text-[13.5px] text-white/55">Not you? Just close this page.</p>
    </ConfirmShell>
  );
}
