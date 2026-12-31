import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { checkRateLimit, getClientIP } from "@/lib/rateLimit";
import { authQuery } from "@openbookings/db";
import { suppressedEmails } from "@openbookings/db/email-suppressions";
import { emailDomainAcceptsMail } from "@openbookings/mailing/email-domain";
import { allowLogin } from "@openbookings/turnstile/login";
import { resolveCallbackPath, resolveCallbackURL } from "@openbookings/auth/callback-url";

const APP_URL = process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co";

/**
 * Where the emailed link lands when the request named no destination, or named
 * one we refused. Not the origin root: that is the marketing page, whereas
 * /login carries the session check that forwards a host on to /onboarding or
 * /dashboard. Signing in successfully and landing on the sales pitch reads as
 * a failure.
 */
const DEFAULT_CALLBACK_PATH = "/login";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body", code: "invalid_request" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request body", code: "invalid_request" }, { status: 400 });
  }

  const { email, callbackURL, turnstileToken } = body as {
    email?: unknown;
    callbackURL?: unknown;
    turnstileToken?: unknown;
  };

  if (!email || typeof email !== "string") {
    return NextResponse.json({ error: "Email is required", code: "invalid_email" }, { status: 400 });
  }

  const atIndex = email.indexOf("@");
  const isValidEmail =
    email.length <= 254 &&
    atIndex > 0 &&
    atIndex < email.length - 1 &&
    email.indexOf(".", atIndex) > atIndex + 1;
  if (!isValidEmail) {
    return NextResponse.json({ error: "Invalid email format", code: "invalid_email" }, { status: 400 });
  }

  const normalizedEmail = email.toLowerCase().trim();

  const clientIp = getClientIP(request);
  const ipRateLimit = checkRateLimit(`ip:${clientIp}`, 5, 10 * 60 * 1000);
  if (!ipRateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests from this IP. Please try again later.", code: "rate_limited", resetTime: ipRateLimit.resetTime },
      { status: 429 }
    );
  }

  // Before the account lookup, so a bot learns nothing from the answer.
  if (!(await allowLogin(turnstileToken, clientIp, "business"))) {
    return NextResponse.json({ error: "Bot check failed", code: "bot_check" }, { status: 403 });
  }

  if (!(await emailDomainAcceptsMail(normalizedEmail))) {
    return NextResponse.json({ error: "This address can't receive email", code: "undeliverable_email" }, { status: 422 });
  }

  // Our email provider drops what we send to these without an error, so
  // "check your inbox" would be about an email that never comes.
  try {
    if ((await suppressedEmails([normalizedEmail], authQuery)).size > 0) {
      return NextResponse.json({ error: "We can't reach this address", code: "blocked_email" }, { status: 422 });
    }
  } catch {
    // If the DB check fails, send: at worst the email doesn't arrive.
  }

  // Block sign-in attempts from private accounts before sending the link
  try {
    const [existingUser] = await authQuery<{ account_type: string | null }>(
      `SELECT account_type FROM "user" WHERE email = $1`,
      [normalizedEmail]
    );
    if (existingUser?.account_type && existingUser.account_type !== "business") {
      return NextResponse.json(
        { error: "This email address is associated with a private account. Please retry with a business email.", code: "private_account" },
        { status: 403 }
      );
    }
  } catch {
    // If the DB check fails, allow the request through — auth will enforce it
  }

  const emailRateLimit = checkRateLimit(`email:${normalizedEmail}`, 3, 10 * 60 * 1000);
  if (!emailRateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait before requesting another link.", code: "rate_limited", resetTime: emailRateLimit.resetTime },
      { status: 429 }
    );
  }

  // Inner call collapses "absent" and "refused" to the default; outer calls
  // turn the surviving path into the absolute URL the email needs.
  const callbackPath = resolveCallbackPath(callbackURL, DEFAULT_CALLBACK_PATH);

  try {
    await auth.api.signInMagicLink({
      headers: request.headers,
      body: {
        email: normalizedEmail,
        callbackURL: resolveCallbackURL(callbackPath, APP_URL),
        // A link that fails to open (expired, already used) comes back to the
        // login card with ?error=<code>, not to callbackURL: that page needs a
        // session and would bounce to /login without saying why. Keeps
        // ?redirect=, so signing in from there still lands where it was going.
        errorCallbackURL: resolveCallbackURL(
          callbackPath === DEFAULT_CALLBACK_PATH ? "/login" : `/login?redirect=${encodeURIComponent(callbackPath)}`,
          APP_URL,
        ),
      },
    });
  } catch (err) {
    console.error("[login-link] signInMagicLink failed:", err);
    return NextResponse.json({ error: "Failed to send email", code: "send_failed" }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
