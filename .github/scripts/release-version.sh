#!/usr/bin/env bash
#
# The release version of a commit on main, in Tesla's style: YEAR.WEEK.N.
#
#   YEAR.WEEK  the ISO week of the commit's own date, in UTC, the week
#              without a leading zero (2026.2.1, not 2026.02.1)
#   N          which change to main this is in that week, counting the
#              commit itself: 1 for the first merge of the week, 2 for the next
#
# Main moves only through the merge queue, one merge commit per pull request,
# so N counts merges. It counts every merge, not only those that rebuilt a
# given app: one number names one commit on main across all images, and an
# app's own releases may skip numbers (2026.50.1, then 2026.50.4).
#
# Worked out from the commit and its first-parent history alone, never from
# the clock: building the same commit again, or rolling back to it, gives the
# same version. Needs that week's history, so a shallow clone is refused.
#
# Usage: release-version.sh [commit]   (default HEAD)
set -euo pipefail

REV="${1:-HEAD}"

if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  echo "release-version: shallow clone, the week's earlier merges are missing (check out with fetch-depth: 0)" >&2
  exit 1
fi

# Newest first along main's own line, each commit's ISO year and week in UTC.
# N is how many commits from the top share the first one's week. awk reads to
# the end instead of exiting early, so git never sees a closed pipe.
TZ=UTC git log --first-parent --date=format-local:'%G %V' --format=%cd "$REV" |
  awk 'NR == 1 { week = $0 }
       !done && $0 == week { n++ ; next }
       { done = 1 }
       END { split(week, w, " "); printf "%d.%d.%d\n", w[1], w[2], n }'
