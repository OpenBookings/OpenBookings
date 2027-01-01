import type { NextConfig } from "next";
import path from "path";
import { withSentryConfig } from "@sentry/nextjs/config";
import createMDX from "@next/mdx";
import { DEVICE_SIZES, IMAGE_QUALITIES, IMAGE_SIZES } from "@openbookings/images";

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

const ContentSecurityPolicy = `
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
`.replace(/\s{2,}/g, " ").trim();

const nextConfig: NextConfig = {
  transpilePackages: ["@openbookings/analytics", "@openbookings/images", "@openbookings/legal", "@openbookings/maps", "@openbookings/messaging", "@openbookings/turnstile"],
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  // Seconds a cached page may still be served, here and by Cloudflare. Next's
  // default is a year: a hotel page nobody opened would greet its next visitor
  // with the prices and cancellation rules of back then.
  expireTime: 3900,

  // Resizing is done by Cloudflare on cdn.openbookings.co, not by this
  // server. The size lists are deliberately short: each width is a separately
  // billed transformation per image.
  images: {
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    imageSizes: [...IMAGE_SIZES],
    deviceSizes: [...DEVICE_SIZES],
    qualities: [...IMAGE_QUALITIES],
  },

  allowedDevOrigins: ["127.0.0.1"],

  // Ship the stylesheets inside the HTML as <style> tags instead of <link>s,
  // so the first paint does not wait on separate CSS requests (Lighthouse's
  // "render-blocking requests"). Most guests arrive cold from search or a
  // shared link, so a fresh copy per page (about 30 KB compressed, though Next
  // also repeats it in the RSC payload) costs less than the extra round trip.
  // Production builds only; the CSP already allows inline styles.
  experimental: {
    inlineCss: true,
  },

  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://eu-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://eu.i.posthog.com/:path*",
      },
      // A legal version as plain text or as its facts. Its name has dots of its own (1.12.md).
      {
        source: "/legal/:locale/:doc/v/:version([^/]+)\\.:format(md|json)",
        destination: "/legal/:locale/:doc/v/:version/raw/:format",
      },
    ];
  },

  async redirects() {
    return [
      // `/privacy` was the canonical URL before legal documents became
      // versioned and localised. It is cited in external places we do not
      // control, so it keeps working permanently. It points at the English
      // document because that is the only reviewed translation; revisit when
      // a locale-negotiating entry point exists.
      {
        source: "/privacy",
        destination: "/legal/en/privacy",
        permanent: true,
      },
      // Short link for the guest Terms of Service, used by the site footer.
      {
        source: "/terms",
        destination: "/legal/en/terms",
        permanent: true,
      },
    ];
  },

  skipTrailingSlashRedirect: true,

  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          // Two years, applied to every openbookings.co subdomain. Add
          // `; preload` and submit at hstspreload.org once that is a
          // commitment we want to make — it is hard to walk back.
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Puts our pages in their own browsing context group, so a page we
          // link to or that opens us cannot reach back through window.opener.
          // `allow-popups` rather than `same-origin`: popups our pages open
          // themselves (Stripe's Link and 3-D Secure flows can) keep their
          // opener, so those flows can still report back.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          {
            key: "Content-Security-Policy",
            value: ContentSecurityPolicy,
          },
        ],
      },
      // Checkout's typeface for Stripe's Payment Element (app/checkout/_lib/
      // appearance.ts). The element runs in Stripe's iframe on Stripe's own
      // origin, and a font loaded from another origin needs this header, or
      // the browser blocks it and Stripe silently falls back to another face.
      {
        source: "/fonts/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
      // Public pages are cached at Cloudflare, so nothing under /api may be:
      // these answers are per-user (session, bookings, messages) or must be
      // live (prices at checkout). A handler that sets its own Cache-Control
      // still wins over this default.
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
    ];
  },
};

// Legal documents live in `content/legal` as MDX and are imported by the
// `/legal/[locale]/[doc]` routes. They are not pages themselves, so
// `pageExtensions` is deliberately left alone — this only registers the
// loader for `.mdx` imports.
// `remark-gfm` enables tables, which legal documents lean on heavily. The
// plugin is named as a string rather than imported: Turbopack serialises the
// MDX config across to its Rust side, so a function reference cannot be
// passed through.
const withMDX = createMDX({
  options: {
    remarkPlugins: [["remark-gfm", {}]],
  },
});

export default withSentryConfig(withMDX(nextConfig), {
  org: "openbookings",
  project: "openbookings-guests",
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Name the release explicitly. Left to the plugin, it falls back to the
  // git HEAD SHA -- but the builder stage holds `turbo prune` output, which
  // has no .git, so detection finds nothing and the artifacts upload with no
  // release attached while events at runtime are tagged NEXT_PUBLIC_RELEASE_SHA.
  // Naming it here is what makes the two line up in the Releases view.
  release: {
    name: process.env.NEXT_PUBLIC_RELEASE_SHA,
  },

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  tunnelRoute: "/monitoring",

  webpack: {
    automaticVercelMonitors: true,
  },

  bundleSizeOptimizations: {
    excludeDebugStatements: true,
  },
});
