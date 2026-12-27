import type { NextConfig } from "next";
import path from "path";
import { withSentryConfig } from "@sentry/nextjs/config";
import createMDX from "@next/mdx";
import { contentSecurityPolicy } from "./lib/csp";
import { DEVICE_SIZES, IMAGE_QUALITIES, IMAGE_SIZES } from "@openbookings/images";

const nextConfig: NextConfig = {
  transpilePackages: ["@openbookings/analytics", "@openbookings/images", "@openbookings/maps", "@openbookings/messaging", "@openbookings/site-config", "@openbookings/support", "@openbookings/turnstile"],
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),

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
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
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
