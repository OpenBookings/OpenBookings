import type { NextConfig } from "next";
import path from "path";
import { withSentryConfig } from "@sentry/nextjs/config";
import createMDX from "@next/mdx";
import { contentSecurityPolicy } from "./lib/csp";
import { DEVICE_SIZES, IMAGE_QUALITIES, IMAGE_SIZES } from "@openbookings/images";

const nextConfig: NextConfig = {
  transpilePackages: ["@openbookings/analytics", "@openbookings/images", "@openbookings/maps", "@openbookings/messaging", "@openbookings/site-config", "@openbookings/turnstile"],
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
            value: contentSecurityPolicy,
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
