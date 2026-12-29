#!/usr/bin/env bash
#
# Release or roll back: point <image>:live at a commit's image, for each app.
#
# `live` is what self-host/compose.yml runs; the server takes it over with
# self-host/update.sh. It moves only here, after the migrations and behind the
# production approval. `main` can't do this: the build jobs move it earlier.
#
# Every image is checked before the first tag moves, so a missing one can't
# leave half the apps on the new version.
#
# Usage: set-live.sh <sha> <app>...
#   IMAGE_BASE   registry and namespace (required)
#   Needs a registry login and docker buildx.
set -euo pipefail

SHA="${1:?commit sha required}"
shift
BASE="${IMAGE_BASE:?IMAGE_BASE required}"

if ! [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::'${SHA}' is not a full 40-character commit SHA"
  exit 1
fi

failed=0
for app in "$@"; do
  image="${BASE}/openbookings-${app}:${SHA}"
  if ! platform="$(docker buildx imagetools inspect "$image" --format '{{json .Image}}')"; then
    echo "::error::${image} is not in the registry: ${app} wasn't built for this commit, or the image has been pruned"
    failed=1
  else
    for arch in amd64 arm64; do
      if ! grep -q "\"architecture\": *\"${arch}\"" <<< "$platform"; then
        echo "::error::${image} is not built for ${arch}"
        failed=1
      fi
    done
  fi
done
[ "$failed" = 0 ] || exit 1

for app in "$@"; do
  docker buildx imagetools create --tag "${BASE}/openbookings-${app}:live" "${BASE}/openbookings-${app}:${SHA}"
  echo "${app}: live is now ${SHA}"
done
