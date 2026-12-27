# ---------- Pruner ----------
FROM oven/bun:1.4-alpine AS pruner
WORKDIR /app
COPY . .
# Pinned: the pruner has no node_modules, so an unpinned `bunx turbo` would
# fetch whatever is latest on npm. Keep in sync with turbo in package.json (pinned exact there).
RUN bunx turbo@2.11.14 prune @openbookings/business --docker
# Produces:
#   /app/out/json/   -> package.jsons only, for install caching
#   /app/out/full/   -> full source of the packages actually needed
#   /app/out/bun.lock, /app/out/package.json, /app/out/turbo.json -> at root

# ---------- Installer ----------
FROM oven/bun:1.4-alpine AS installer
# Floor, not an exact pin: Alpine drops old -rN revisions when the repo
# rotates, which turns an exact pin into a sudden 404 on an unrelated day.
RUN apk add --no-cache 'openssl>=3.5.7'
WORKDIR /app

COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/bun.lock ./bun.lock

RUN bun install --frozen-lockfile

# ---------- Builder ----------
# Node, not Bun, runs `next build`. Bun 1.3.14 on musl segfaults while
# tearing down Next 16.3's build workers -- *after* the output is fully
# written -- so a perfectly good build exits 139 (the same crash, same
# address, hit web, business and docs at once when Next went 16.2 -> 16.3;
# the Bun image digest was unchanged across the last green build). Bun
# still resolves and installs the deps, and still runs the server in
# production; only this step needs Node. Keep the major line in step with
# `engines.node` in the root package.json.
# Pinned to a release, not a floating tag: 26.12.1 fixed the Brotli decoder
# RCE (CVE-2026-111497). Dependabot raises the patch and minor.
FROM node:26.15.1-alpine AS builder
WORKDIR /app

# This app's own origin.
ARG NEXT_PUBLIC_BUSINESS_URL
# The public site's origin, for "view live page" links out of the dashboard.
ARG NEXT_PUBLIC_WEB_URL
ARG NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
ARG NEXT_PUBLIC_MAPTILER_API_KEY
ARG NEXT_PUBLIC_MAPTILER_STYLE_ID
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_REALTIME_WORKER_URL
ARG NEXT_PUBLIC_CHATWOOT_BASE_URL
# The commit this image was built from. NEXT_PUBLIC_ so the browser bundle
# carries it too: Sentry and PostHog both tag client-side events with it,
# which is what makes "which release served this?" answerable at all.
ARG NEXT_PUBLIC_RELEASE_SHA

ENV NEXT_PUBLIC_BUSINESS_URL=$NEXT_PUBLIC_BUSINESS_URL
ENV NEXT_PUBLIC_WEB_URL=$NEXT_PUBLIC_WEB_URL
ENV NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY
ENV NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST
ENV NEXT_PUBLIC_MAPTILER_API_KEY=$NEXT_PUBLIC_MAPTILER_API_KEY
ENV NEXT_PUBLIC_MAPTILER_STYLE_ID=$NEXT_PUBLIC_MAPTILER_STYLE_ID
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
ENV NEXT_PUBLIC_REALTIME_WORKER_URL=$NEXT_PUBLIC_REALTIME_WORKER_URL
ENV NEXT_PUBLIC_CHATWOOT_BASE_URL=$NEXT_PUBLIC_CHATWOOT_BASE_URL
ENV NEXT_PUBLIC_RELEASE_SHA=$NEXT_PUBLIC_RELEASE_SHA

# "true" builds the image other people run on their own domains (target
# `self-host`, see self-host/). Its settings are read when it starts, so
# nothing below may be fixed at build time.
ARG NEXT_PUBLIC_SELF_HOSTED
ENV NEXT_PUBLIC_SELF_HOSTED=$NEXT_PUBLIC_SELF_HOSTED

# Bun's isolated linker keeps each workspace's deps (and its .bin) in
# <workspace>/node_modules; the root node_modules only holds the store
# plus the root package's own deps, so copying it alone leaves no `next`.
COPY --from=installer /app/ .
COPY --from=pruner /app/out/full/ .

# npm is only a script runner here: the install was Bun's, and npm just
# puts apps/business/node_modules/.bin on PATH and runs the same `build`
# script, so package.json stays the single source of truth.
#
# SENTRY_AUTH_TOKEN is mounted rather than passed as an ARG: build args are
# recorded in build metadata and provenance attestations, and this token can
# write to every project in the org. Nothing reads it at runtime -- it is
# only needed here, to upload the source maps `next build` generates.
#
# Self-hosted: Next writes every NEXT_PUBLIC_ variable that is set, even to
# nothing, into the bundle, and prerendered pages would carry the build's
# settings. So the empty ones are unset and every page renders on request.
#
# When the secret is not supplied (a local build, a forked PR) the mount
# is simply not created, and withSentryConfig skips the upload rather
# than failing the build -- so `cat` has to be guarded, not assumed.
RUN --mount=type=secret,id=sentry_auth_token \
    if [ -f /run/secrets/sentry_auth_token ]; then \
      export SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token)"; \
    fi; \
    if [ "$NEXT_PUBLIC_SELF_HOSTED" = "true" ]; then \
      for name in $(env | sed -n 's/^\(NEXT_PUBLIC_[A-Z0-9_]*\)=$/\1/p'); do unset "$name"; done; \
      echo 'export const dynamic = "force-dynamic";' >> apps/business/app/layout.tsx; \
    fi; \
    cd apps/business && npm run build

# ---------- Production ----------
FROM oven/bun:1.4-alpine AS production
RUN apk add --no-cache 'openssl>=3.5.7'
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 --ingroup nodejs nextjs

RUN mkdir -p ./apps/business/public
COPY --from=builder --chown=nextjs:nodejs /app/apps/business/public ./apps/business/public
COPY --from=builder --chown=nextjs:nodejs /app/apps/business/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/business/.next/static ./apps/business/.next/static

USER nextjs
EXPOSE 8081
CMD ["sh", "-c", "HOSTNAME=0.0.0.0 exec bun apps/business/server.js"]

# ---------- Self-host ----------
FROM oven/bun:1.4-alpine AS self-host-start
WORKDIR /app
COPY --from=builder /app/ .
RUN bun build apps/business/scripts/self-host-start.ts --target=bun --outfile=/self-host-start.js

FROM production AS self-host
COPY --from=self-host-start --chown=nextjs:nodejs /self-host-start.js ./self-host-start.js
CMD ["sh", "-c", "bun self-host-start.js && HOSTNAME=0.0.0.0 exec bun apps/business/server.js"]

# Last, so a build without a target is still the hosted image.
FROM production
