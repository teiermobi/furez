#!/bin/sh
# Builds resources/icon.icns and resources/icon.png from scripts/make-icon.swift.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
set="$work/icon.iconset"
mkdir -p "$set"
for size in 16 32 128 256 512; do
  swift scripts/make-icon.swift "$set/icon_${size}x${size}.png" "$size"
  swift scripts/make-icon.swift "$set/icon_${size}x${size}@2x.png" "$((size * 2))"
done
iconutil -c icns "$set" -o resources/icon.icns
cp "$set/icon_512x512@2x.png" resources/icon.png
rm -rf "$work"
echo "resources/icon.icns, resources/icon.png"
