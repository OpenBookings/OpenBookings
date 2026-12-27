import { oneLine, originsOf, upgradeToHttps } from "@openbookings/site-config/csp";

// `eval` is only needed by the dev-time React Refresh runtime, and the
// localhost origin only by the local guest app, so neither ships to
// production.
const isDev = process.env.NODE_ENV !== "production";
const DEV_SCRIPT_SRC = isDev ? " 'unsafe-eval' http://localhost:3000" : "";

// Host support: the panel's websocket to Chatwoot (contact room, read-only
// events) and the attachment images it shows. Everything else goes through
// our own server. Empty when NEXT_PUBLIC_CHATWOOT_BASE_URL is unset.
const chatwootOrigin = process.env.NEXT_PUBLIC_CHATWOOT_BASE_URL
  ? new URL(process.env.NEXT_PUBLIC_CHATWOOT_BASE_URL).origin
  : "";
const CHATWOOT_IMG = chatwootOrigin ? ` ${chatwootOrigin}` : "";
const CHATWOOT_CONNECT = chatwootOrigin ? ` ${chatwootOrigin.replace(/^http/, "ws")}` : "";

// Cloudflare Turnstile on the sign-in form: a script, and an iframe for the challenge.
const TURNSTILE_SRC = "https://challenges.cloudflare.com";

// The R2 host in connect-src is wildcarded over its first label because the
// S3 SDK signs virtual-hosted-style URLs, so browser uploads go to
// `<bucket>.<account>.eu.r2.cloudflarestorage.com`, not to the bare R2_ENDPOINT
// host. CSP matches hosts literally, and a blocked upload surfaces only as
// `TypeError: Failed to fetch`. `bun scripts/check-storage.ts` asserts this.
/** The policy of business.openbookings.co. */
export const contentSecurityPolicy = oneLine(`
  default-src 'self';
  script-src 'self' 'unsafe-inline' https://*.openbookings.co https://eu-assets.i.posthog.com https://*.posthog.com https://connect-js.stripe.com https://js.stripe.com ${TURNSTILE_SRC}${DEV_SCRIPT_SRC};
  style-src 'self' 'unsafe-inline' https://eu-assets.i.posthog.com;
  img-src 'self' data: blob: https://*.openbookings.co https://*.google.com https://*.googleusercontent.com https://*.maptiler.com https://*.stripe.com https://api.dicebear.com${CHATWOOT_IMG};
  font-src 'self';
  media-src 'self';
  connect-src 'self' https://*.i.posthog.com https://*.openbookings.co https://*.posthog.com https://api.maptiler.com https://connect-js.stripe.com https://*.b6179511ad9c5bce324a9e76135c6bbc.eu.r2.cloudflarestorage.com wss://ob-durableobjects.w-vanderwal.workers.dev${CHATWOOT_CONNECT} wss://chatwoot.openbookings.co/cable;
  worker-src 'self' blob:;
  frame-ancestors 'none';
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  upgrade-insecure-requests; block-all-mixed-content;
  frame-src 'self' https://connect-js.stripe.com https://js.stripe.com ${TURNSTILE_SRC};
`);

/**
 * The policy of a self-hosted console, from its operator's settings: their own
 * domains and the services they use, and none of ours. Photos are uploaded
 * straight from the browser to R2_ENDPOINT.
 */
export function selfHostedPolicy(env: Record<string, string | undefined>): string {
  const own = originsOf(env.NEXT_PUBLIC_BUSINESS_URL, env.NEXT_PUBLIC_WEB_URL);
  // The demo hotels' photos are on our CDN.
  const demo = env.TESTING === "true" ? "https://cdn.openbookings.co" : undefined;
  const images = originsOf(env.MEDIA_BASE_URL, env.NEXT_PUBLIC_BRAND_LOGO_URL, env.NEXT_PUBLIC_BACKDROP_URL, demo);
  // Without path-style addressing the bucket is a subdomain of the endpoint.
  const storage = originsOf(env.R2_ENDPOINT);
  const uploads = env.R2_FORCE_PATH_STYLE === "true" ? storage : storage.replace("://", "://*.");
  const posthog = env.NEXT_PUBLIC_POSTHOG_KEY ? "https://*.posthog.com" : "";
  const realtime = originsOf(env.NEXT_PUBLIC_REALTIME_WORKER_URL).replace(/^http/, "ws");
  return oneLine(`
    default-src 'self';
    script-src 'self' 'unsafe-inline' https://connect-js.stripe.com https://js.stripe.com ${TURNSTILE_SRC} ${posthog};
    style-src 'self' 'unsafe-inline';
    img-src 'self' data: blob: ${own} ${images} https://*.maptiler.com https://*.stripe.com;
    font-src 'self';
    media-src 'self';
    connect-src 'self' https://api.maptiler.com https://connect-js.stripe.com ${uploads} ${posthog} ${realtime};
    worker-src 'self' blob:;
    frame-ancestors 'none';
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    frame-src 'self' https://connect-js.stripe.com https://js.stripe.com ${TURNSTILE_SRC};
    ${upgradeToHttps(env.NEXT_PUBLIC_BUSINESS_URL)}
  `);
}
