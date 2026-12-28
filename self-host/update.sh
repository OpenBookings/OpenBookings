#!/usr/bin/env bash
# Moves this computer to the released version. A failed download changes nothing.
set -euo pipefail
cd "$(dirname "$0")"

git pull --ff-only
docker compose pull
# Fails when a new version doesn't start; the old images are still there then.
docker compose up -d --remove-orphans --wait --wait-timeout 180
# Compose doesn't notice that the mounted jobs.ts changed.
if docker compose ps --services | grep -qx jobs; then docker compose restart jobs; fi
docker image prune -f
