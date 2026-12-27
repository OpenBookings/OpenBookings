/**
 * Registers the three webhooks with Stripe and prints their signing secrets as
 * lines for .env. setup.sh runs it once; Stripe shows a secret only when the
 * webhook is made.
 */
import { stripe, STRIPE_API_VERSION } from "@openbookings/stripe";

type Event = Parameters<typeof stripe.webhookEndpoints.create>[0]["enabled_events"][number];

const WEBHOOKS: { secret: string; site: string; path: string; connect: boolean; events: Event[] }[] = [
  {
    secret: "WEB_STRIPE_WEBHOOK_SECRET",
    site: "NEXT_PUBLIC_WEB_URL",
    path: "/api/stripe/webhook",
    connect: true,
    events: [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
      "checkout.session.async_payment_failed",
      "checkout.session.expired",
    ],
  },
  {
    secret: "BUSINESS_STRIPE_WEBHOOK_SECRET",
    site: "NEXT_PUBLIC_BUSINESS_URL",
    path: "/api/stripe/webhook",
    connect: true,
    events: [
      "account.updated",
      "account.external_account.created",
      "account.external_account.updated",
      "account.external_account.deleted",
      "charge.refunded",
      "charge.dispute.created",
      "charge.dispute.closed",
    ],
  },
  {
    secret: "STRIPE_PLATFORM_WEBHOOK_SECRET",
    site: "NEXT_PUBLIC_BUSINESS_URL",
    path: "/api/stripe/platform-webhook",
    connect: false,
    events: ["application_fee.created", "application_fee.refunded"],
  },
];

const wanted = WEBHOOKS.map((webhook) => ({ ...webhook, url: `${process.env[webhook.site]}${webhook.path}` }));

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

const existing = await stripe.webhookEndpoints
  .list({ limit: 100 })
  .autoPagingToArray({ limit: 1000 })
  .catch((error) => fail(`Stripe said: ${reason(error)}\nCorrect the keys in .env and run ./setup.sh again.`));

// All or nothing: with one already there, its secret can't be read any more.
const taken = wanted.filter(({ url }) => existing.some((endpoint) => endpoint.url === url));
if (taken.length > 0) {
  fail(
    `Stripe already has ${taken.map(({ url }) => url).join(", ")}. ` +
      `Delete it in Stripe (Developers > Webhooks) and run ./setup.sh again, or put the signing secrets in .env yourself: ${WEBHOOKS.map(({ secret }) => secret).join(", ")}.`,
  );
}

const made: { id: string; line: string }[] = [];
try {
  for (const { secret, url, connect, events } of wanted) {
    const endpoint = await stripe.webhookEndpoints.create({ url, connect, enabled_events: events, api_version: STRIPE_API_VERSION });
    made.push({ id: endpoint.id, line: `${secret}=${endpoint.secret}` });
  }
} catch (error) {
  // Undone, so the next try starts clean.
  for (const { id } of made) await stripe.webhookEndpoints.del(id).catch(() => {});
  fail(`Stripe said: ${reason(error)}`);
}
console.log(made.map(({ line }) => line).join("\n"));
