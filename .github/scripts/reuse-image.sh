#!/usr/bin/env bash
#
# On a push to main: reuse the image the merge queue built for this commit.
#
# The merge queue builds and pushes <image>:<sha> for the exact commit main
# then moves to, so on the push there is nothing left to build: point
# <image>:main at it and skip the build. The image is not there when the
# queue did not build this app for this commit: the push is measured from the
# last release (release-base.sh), so it can include an app that changed only
# in an earlier merge whose own run was cancelled or never released; or two
# pull requests merged in one group and the app changed only in the first; or
# a push outside the queue. The job then builds it as before.
#
# Usage: reuse-image.sh <image> <sha>     (image without a tag)
#   Writes reused=true|false to $GITHUB_OUTPUT (stdout when unset). Needs a
#   registry login and docker buildx.
set -euo pipefail

IMAGE="${1:?image required}"
SHA="${2:?commit sha required}"
OUT="${GITHUB_OUTPUT:-/dev/stdout}"

if ! [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::reuse-image: '${SHA}' is not a commit sha"
  exit 1
fi

if docker buildx imagetools inspect "${IMAGE}:${SHA}" > /dev/null 2>&1; then
  # Copies the tag only: no layer moves, and ${IMAGE}:main gets the digest the
  # queue tested.
  docker buildx imagetools create --tag "${IMAGE}:main" "${IMAGE}:${SHA}"
  echo "${IMAGE}:${SHA} was built in the merge queue; ${IMAGE}:main now points at it"
  echo "reused=true" >> "$OUT"
else
  echo "${IMAGE}:${SHA} is not in the registry (not built in the merge queue), so it is built now"
  echo "reused=false" >> "$OUT"
fi
