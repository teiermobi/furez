#!/bin/sh
# Packs FUREZ and puts it into /Applications, replacing an older copy. Quit FUREZ first.
set -eu
cd "$(dirname "$0")/.."
if pgrep -xq FUREZ; then
  echo "FUREZ läuft noch. Bitte zuerst beenden." >&2
  exit 1
fi
npx electron-forge package
app=$(find out -maxdepth 2 -name FUREZ.app -type d | head -n 1)
rm -rf /Applications/FUREZ.app
cp -R "$app" /Applications/FUREZ.app
echo "/Applications/FUREZ.app"
