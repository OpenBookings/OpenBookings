#!/usr/bin/env bash
#
# The commit production was last released from: what `detect` measures a push
# to main against, instead of the push's own `before`.
#
# Why not `before`: main's CI runs one at a time (the concurrency group in
# ci.yml), and GitHub keeps only one run waiting behind it. When another push
# arrives while a release waits for approval, the run already waiting is
# cancelled, and the changes of its push are then in no run's diff. Apps they
# touched are not rolled and their migrations are not applied, while every
# run that does finish looks green. A release that is rejected or fails loses
# its changes the same way. (#259's migrations 0066 and 0067 waited a day like
# this; #274 and #275's run was cancelled the same way and only got out
# because #276 happened to touch packages/db.)
#
# The release job publishes a GitHub Release, tagged with the release version
# (release-version.sh), on the commit it released -- after the roll and the
# probe, so only a release that held is tagged. The newest such tag on main's
# first-parent line before <head> is therefore what production runs. A release
# whose publish failed leaves no tag: the next push is then measured from the
# release before it, which rolls more than needed, never less.
#
# Before <head>, not at it: a re-run of an already released commit then rolls
# that commit again, as it always has, instead of finding nothing to do.
#
# Usage: release-base.sh <head-sha>
#   prints the base commit's full sha, or nothing when main has no release tag
#   before <head> (the caller then treats every app as affected and applies
#   migrations). Needs the history and the tags (fetch-depth: 0).
set -euo pipefail

HEAD_SHA="${1:?head commit required}"

if tag="$(git describe --first-parent --tags --abbrev=0 \
  --match '[0-9][0-9][0-9][0-9].[0-9]*.[0-9]*' "${HEAD_SHA}^" 2>/dev/null)"; then
  sha="$(git rev-parse "${tag}^{commit}")"
  echo "release-base: production was last released at ${tag} (${sha:0:8}); measuring ${sha:0:8}..${HEAD_SHA:0:8}" >&2
  echo "$sha"
else
  echo "::warning::release-base: no release tag before ${HEAD_SHA:0:8}, so every app counts as affected and migrations run" >&2
fi
