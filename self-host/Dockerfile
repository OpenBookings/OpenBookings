# The tools a self-hosted install runs next to the sites: database and storage
# setup, scheduled jobs, Stripe webhooks. Built from the repo root.
FROM oven/bun:1.5-alpine AS pruner
WORKDIR /app
COPY . .
# Keep in sync with turbo in package.json (pinned exact there).
RUN bunx turbo@2.11.14 prune @openbookings/self-host --docker

FROM oven/bun:1.5-alpine
WORKDIR /app
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/bun.lock ./bun.lock
RUN bun install --frozen-lockfile --production
COPY --from=pruner /app/out/full/ .
ENV NODE_ENV=production
WORKDIR /app/self-host
USER bun
CMD ["bun", "scripts/setup.ts"]
