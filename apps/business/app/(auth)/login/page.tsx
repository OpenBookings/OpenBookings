import { auth } from "@/lib/auth";
import { sessionForApp } from "@openbookings/auth/server";
import { gateFor } from "@/lib/security/gate";
import { gatePageForStoppedSession } from "@/lib/security/gate-redirect";
import { BACKDROP_COOKIE } from "@openbookings/images";
import { getBackdrop } from "@openbookings/images/server";
import { RememberBackdrop } from "@openbookings/images/react";
import { resolveCallbackPath } from "@openbookings/auth/callback-url";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { LoginClient } from "./login-client";

const PRIVATE_ACCOUNT_MESSAGE =
  "This email address is associated with a private account. Please retry with a business email.";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string; error?: string }>;
}) {
  // Deliberately the raw session, not getServerSession(): this page needs to
  // distinguish "signed in as a guest" (show an explanation, sign out) from
  // "not signed in" (show the form), and the validated helper collapses both
  // to null.
  const [params, session, { backdrop, persist }] = await Promise.all([
    searchParams,
    auth.api.getSession({ headers: await headers() }),
    cookies().then((jar) => getBackdrop(jar.get(BACKDROP_COOKIE)?.value)),
  ]);
  const remember = persist && backdrop ? <RememberBackdrop id={backdrop.id} /> : null;

  if (session?.user) {
    const host = session.user.account_type === "business" ? sessionForApp(session, "business") : null;
    const decision = host ? await gateFor(host) : null;
    if (decision === "signed-out") {
      // The session row is gone (a passkey reset, "sign out everywhere"), but
      // the cookie cache still carries it: show the form and clear the cookie,
      // or every page would send this session back here.
      return (
        <>
          <LoginClient backdrop={backdrop} initialError={null} signOutOnMount />
          {remember}
        </>
      );
    }
    if (session.user.account_type === "business") {
      // Already signed in — never show the login form. Only allow local paths
      // as redirect targets.
      const target = resolveCallbackPath(params.redirect, "/onboarding");
      // A session the passkey gate stops goes to the gate page first, or a
      // page that reads it as signed out would bounce it back here forever.
      const gatePage = decision ? gatePageForStoppedSession(decision, target) : null;
      redirect(gatePage ?? target);
    }
    // Signed in with a non-business account: show the login form with an
    // explanation; the client signs the session out so they can retry.
    return (
      <>
        <LoginClient backdrop={backdrop} initialError={PRIVATE_ACCOUNT_MESSAGE} signOutOnMount />
        {remember}
      </>
    );
  }

  const initialError = params.error === "private_account" ? PRIVATE_ACCOUNT_MESSAGE : null;

  return (
    <>
      <LoginClient backdrop={backdrop} initialError={initialError} />
      {remember}
    </>
  );
}
