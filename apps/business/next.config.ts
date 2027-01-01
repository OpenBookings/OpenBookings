import type { NextConfig } from "next";
import path from "path";
import { withSentryConfig } from "@sentry/nextjs/config";
import createMDX from "@next/mdx";
import { DEVICE_SIZES, IMAGE_QUALITIES, IMAGE_SIZES } from "@openbookings/images";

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
const ContentSecurityPolicy = `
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
`.replace(/\s{2,}/g, " ").trim();

const nextConfig: NextConfig = {
  transpilePackages: ["@openbookings/analytics", "@openbookings/images", "@openbookings/legal", "@openbookings/maps", "@openbookings/messaging", "@openbookings/support", "@openbookings/turnstile"],
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),

  // Bundled, the font library of pdfkit can't find its own files.
  serverExternalPackages: ["pdfkit"],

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

  async redirects() {
    return [
      {
        source: "/dashboard/analytics/sell-through",
        destination: "/dashboard/analytics/occupancy",
        permanent: true,
      },
      {
        source: "/dashboard/analytics/bookings",
        destination: "/dashboard/analytics/booking-patterns",
        permanent: true,
      },
      // The Payouts page made way for a Stripe link in the sidebar; Billing is all
      // that is left under /dashboard/finance. Old links and Stripe's return URL land there.
      {
        source: "/dashboard/finance",
        destination: "/dashboard/finance/billing",
        permanent: false,
      },
    ];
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
        source: "/legal/:doc/v/:version([^/]+)\\.:format(md|json)",
        destination: "/legal/:doc/v/:version/raw/:format",
      },
    ];
  },

  skipTrailingSlashRedirect: true,

  async headers() {
    return [
      // Host-only legal texts: kept out of search engines and shared caches
      // even if a response ever escaped the sign-in check.
      {
        source: "/legal/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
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
          { key: "Content-Security-Policy", value: ContentSecurityPolicy },
          // The host console has nothing for search engines: every page is
          // kept out, sign-in included. A header rather than a robots.txt
          // Disallow, because a crawler that may not fetch a page never sees
          // that it is noindex, and can still list its bare URL from a link.
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The signer's page: its URL holds the token that accepts the Host
      // Agreement, so no request from it sends a Referer, same-origin ones
      // (the /ingest proxy to PostHog) included. After the rule above, so
      // this Referrer-Policy wins.
      {
        source: "/sign/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

// The Host Agreement lives in `content/legal` as MDX, imported by the
// `/legal/host-agreement` routes. Set up as in apps/web: only the `.mdx`
// loader is registered (pages stay .tsx), and `remark-gfm` is named as a
// string because Turbopack serialises the MDX config to its Rust side.
const withMDX = createMDX({
  options: {
    remarkPlugins: [["remark-gfm", {}]],
  },
});

export default withSentryConfig(withMDX(nextConfig), {
  org: "openbookings",
  project: "openbookings-business",
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Name the release explicitly. Left to the plugin, it falls back to the
  // git HEAD SHA -- but the builder stage holds `turbo prune` output, which
  // has no .git, so detection finds nothing and the artifacts upload with no
  // release attached while events at runtime are tagged NEXT_PUBLIC_RELEASE_SHA.
  // Naming it here is what makes the two line up in the Releases view.
  release: {
    name: process.env.NEXT_PUBLIC_RELEASE_SHA,
  },

  silent: !process.env.CI,

  widenClientFileUpload: true,

  tunnelRoute: "/monitoring",

  webpack: {
    automaticVercelMonitors: true,
  },

  bundleSizeOptimizations: {
    excludeDebugStatements: true,
  },
});
