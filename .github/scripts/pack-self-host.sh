#!/usr/bin/env bash
#
# Packs what people download to run OpenBookings on their own server: the
# files in self-host/ that setup.sh needs, set to one version's images.
#
# Usage: pack-self-host.sh <version> <output.tar.gz>
set -euo pipefail

VERSION="$1"
OUT="$2"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -m 755 "$WORK/openbookings"
cp "$ROOT/self-host/setup.sh" "$ROOT/self-host/compose.yml" "$ROOT/self-host/Caddyfile" "$ROOT/LICENSE" "$WORK/openbookings/"
sed -i "s/\${VERSION:-latest}/\${VERSION:-$VERSION}/" "$WORK/openbookings/compose.yml"
if grep -q latest "$WORK/openbookings/compose.yml"; then
  echo "pack-self-host: compose.yml still has an image without the version" >&2
  exit 1
fi
chmod 644 "$WORK"/openbookings/*
chmod 755 "$WORK/openbookings/setup.sh"

# Owned by root: unpacked by root, tar would otherwise give them to the
# server's user with the runner's id.
tar --owner=0 --group=0 --numeric-owner -czf "$OUT" -C "$WORK" openbookings
