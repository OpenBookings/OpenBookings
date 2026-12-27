import { oneLine, originsOf, upgradeToHttps } from "@openbookings/site-config/csp";

// Stripe.js and the Payment Element load scripts, open iframes and call the
// API from Stripe-owned origins, so each needs allowing explicitly.
// Source: https://docs.stripe.com/security/guide#csp-js
// The *.link.com entries cover Link, which the Payment Element offers by
// default — they can be dropped if Link is disabled in the Stripe Dashboard.
const STRIPE_SCRIPT_SRC = "https://js.stripe.com https://*.js.stripe.com";
const STRIPE_FRAME_SRC = "https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://link.com https://*.link.com";
const STRIPE_CONNECT_SRC = "https://api.stripe.com https://link.com https://*.link.com";
const STRIPE_IMG_SRC = "https://*.stripe.com https://*.link.com";

// Cloudflare Turnstile (sign-in, checkout, review reports): api.js is a script, and the
// challenge itself renders in an iframe from the same origin.
// Source: https://developers.cloudflare.com/turnstile/reference/content-security-policy/
const TURNSTILE_SRC = "https://challenges.cloudflare.com";

// `eval` is only needed by the dev-time React Refresh runtime, and the sibling
// localhost origins only by local development, so neither ships to production.
const isDev = process.env.NODE_ENV !== "production";
const DEV_SCRIPT_SRC = isDev ? " 'unsafe-eval'" : "";
const localDevSrc = isDev
  ? " https://web.localhost:3002 https://business.localhost:3001"
  : "";

/** The policy of openbookings.co. */
export const contentSecurityPolicy = oneLine(`
  default-src 'self';
  script-src 'self' 'unsafe-inline'${DEV_SCRIPT_SRC} https://*.openbookings.co https://eu-assets.i.posthog.com https://internal-j.posthog.com ${STRIPE_SCRIPT_SRC} ${TURNSTILE_SRC};
  style-src 'self' 'unsafe-inline' https://*.openbookings.co https://eu-assets.i.posthog.com;
  img-src 'self' data: blob: https://cdn.openbookings.co https://*.google.com https://*.googleusercontent.com https://*.openbookings.co ${STRIPE_IMG_SRC};
  font-src 'self';
  connect-src 'self' https://*.algolia.net https://*.i.posthog.com https://*.openbookings.co https://internal-j.posthog.com https://*.posthog.com https://*.maptiler.com ${STRIPE_CONNECT_SRC}${localDevSrc} wss://ob-durableobjects.w-vanderwal.workers.dev;
  worker-src 'self' blob:;
  frame-src 'self' https://*.posthog.com ${STRIPE_FRAME_SRC} ${TURNSTILE_SRC};
  frame-ancestors 'none';
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  upgrade-insecure-requests;
  block-all-mixed-content;
`);

/**
 * The policy of a self-hosted site, from its operator's settings: their own
 * domains and the services they use, and none of ours.
 */
export function selfHostedPolicy(env: Record<string, string | undefined>): string {
  const own = originsOf(env.NEXT_PUBLIC_WEB_URL, env.NEXT_PUBLIC_BUSINESS_URL);
  // The demo hotels' photos are on our CDN.
  const demo = env.TESTING === "true" ? "https://cdn.openbookings.co" : undefined;
  const images = originsOf(env.MEDIA_BASE_URL, env.NEXT_PUBLIC_BRAND_LOGO_URL, env.NEXT_PUBLIC_BACKDROP_URL, demo);
  const posthog = env.NEXT_PUBLIC_POSTHOG_KEY ? "https://*.posthog.com" : "";
  const realtime = originsOf(env.NEXT_PUBLIC_REALTIME_WORKER_URL).replace(/^http/, "ws");
  return oneLine(`
    default-src 'self';
    script-src 'self' 'unsafe-inline' ${STRIPE_SCRIPT_SRC} ${TURNSTILE_SRC} ${posthog};
    style-src 'self' 'unsafe-inline';
    img-src 'self' data: blob: ${own} ${images} https://*.googleusercontent.com ${STRIPE_IMG_SRC};
    font-src 'self';
    connect-src 'self' https://*.maptiler.com ${STRIPE_CONNECT_SRC} ${posthog} ${realtime};
    worker-src 'self' blob:;
    frame-src 'self' ${STRIPE_FRAME_SRC} ${TURNSTILE_SRC};
    frame-ancestors 'none';
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    ${upgradeToHttps(env.NEXT_PUBLIC_WEB_URL)}
  `);
}
