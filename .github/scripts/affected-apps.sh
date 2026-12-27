#!/usr/bin/env bash
#
# Which deployable apps a range of commits affects, from Turborepo's package
# graph: an app is affected when a file in it changed, or in a workspace
# package it depends on, or in its own entries of bun.lock. So a change to
# packages/ai rebuilds only the apps that use it, and a dependency bump for the
# support bot does not rebuild the web app.
#
# What Turborepo cannot see stays a path rule in ci.yml's `detect` job:
# ci.yml, .github/scripts, the root package.json and turbo.json (every app),
# and the docs and legal texts the support bot searches.
#
# Fails safe: without a usable base commit, or when Turborepo errors, every app
# counts as affected.
#
# Usage: affected-apps.sh <base-sha> <head-sha>
#   prints one `app=true|false` line per app (web, business, docs, legal, admin,
#   support, siteminder, invoice-job), ready for $GITHUB_OUTPUT. Needs the history between
#   the two commits (fetch-depth: 0) and Bun; nothing installed.
set -euo pipefail

BASE="${1:-}"
HEAD_SHA="${2:?head commit required}"

# output key : workspace path
APPS="web:apps/web business:apps/business docs:apps/docs legal:apps/legal admin:apps/admin support:apps/support-bot siteminder:apps/siteminder invoice-job:apps/invoice-job"

all() {
  for pair in $APPS; do echo "${pair%%:*}=$1"; done
}

if ! [[ "$BASE" =~ ^[0-9a-f]{40}$ ]] || [[ "$BASE" =~ ^0+$ ]] || ! git cat-file -e "${BASE}^{commit}" 2>/dev/null; then
  echo "affected-apps: no usable base commit ('${BASE}'), so every app counts as affected" >&2
  all true
  exit 0
fi

# The same Turborepo the repository pins, without installing anything else.
version="$(jq -r '.devDependencies.turbo // empty' package.json)"
if [ -z "$version" ]; then
  echo "affected-apps: no turbo version in package.json, so every app counts as affected" >&2
  all true
  exit 0
fi

# Turborepo prints a banner line ("• turbo 2.x") before the JSON.
if ! json="$(TURBO_TELEMETRY_DISABLED=1 TURBO_SCM_BASE="$BASE" TURBO_SCM_HEAD="$HEAD_SHA" \
  bunx "turbo@${version}" ls --affected --output=json 2>/dev/null | sed '/^•/d')" \
  || ! paths="$(jq -r '.packages.items[].path' <<<"$json" 2>/dev/null)"; then
  echo "affected-apps: turbo ls --affected failed, so every app counts as affected" >&2
  all true
  exit 0
fi

echo "affected-apps: ${BASE:0:8}..${HEAD_SHA:0:8} affects: $(tr '\n' ' ' <<<"$paths")" >&2
for pair in $APPS; do
  key="${pair%%:*}"
  dir="${pair#*:}"
  if grep -qxF "$dir" <<<"$paths"; then echo "${key}=true"; else echo "${key}=false"; fi
done
