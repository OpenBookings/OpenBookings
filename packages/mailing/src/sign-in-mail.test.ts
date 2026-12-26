import { expect, test } from "bun:test";
import { signInLinkMail } from "./sign-in-mail";
import { readable } from "./test-html";

const URL = "https://openbookings.co/auth/confirm?token=abc&email=a%40b.co";

test("the sign-in mail has the link on the button and to copy, and says how long it works", async () => {
  const mail = await signInLinkMail({ url: URL, email: "anna@example.com", expiresInMinutes: 15 });
  const html = readable(mail.html);
  expect(mail.subject).toBe("Your sign-in link for OpenBookings");
  expect(html).toContain("Works once, for 15 minutes");
  expect(html).toContain("anna@example.com");
  expect(html).toContain("Not you? Ignore this.");
  expect(html.split(URL.replaceAll("&", "&amp;"))).toHaveLength(3);
});

test("an address or link can't inject markup", async () => {
  const { html } = await signInLinkMail({
    email: `"><img src=x onerror=alert(1)>@evil.example`,
    url: `https://openbookings.co/x?a=1&b=2"><script>alert(1)</script>`,
    expiresInMinutes: 15,
  });
  expect(html).not.toContain("<script>alert(1)</script>");
  expect(html).not.toContain("<img src=x");
  expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;@evil.example");
});
