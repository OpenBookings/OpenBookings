#!/usr/bin/env bash
# Moves this computer to the released version. A failed download changes nothing.
set -euo pipefail
cd "$(dirname "$0")"

git pull --ff-only
docker compose pull
docker compose up -d --remove-orphans
# Compose doesn't notice that the mounted jobs.ts changed.
if docker compose ps --services | grep -qx jobs; then docker compose restart jobs; fi
docker image prune -f
