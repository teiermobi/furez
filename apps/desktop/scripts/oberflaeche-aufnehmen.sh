#!/bin/sh
# Takes a version of the camera interface into the app: scripts/oberflaeche-aufnehmen.sh <folder with FUREZ.BIN>
# Makes resources/oberflaeche/<version>/ with the three files and paket.json. Nothing else has to change; the test
# "every version that comes with the app is whole" checks the result. The version counts as untested and is not offered
# until the line "tested": false is taken out of its paket.json, which is done after it has run on a real camera.
set -eu
quelle=$1
ziel=$(cd "$(dirname "$0")/.." && pwd)/resources/oberflaeche
wort=$(od -An -tu4 -j12 -N4 "$quelle/FUREZ.BIN" | tr -d ' ')
[ "$wort" -gt 0 ] || { echo "FUREZ.BIN nennt keine Version."; exit 1; }
version=$((wort >> 16)).$(((wort >> 8) & 255)).$((wort & 255))
[ ! -e "$ziel/$version" ] || { echo "$version ist schon da."; exit 1; }
mkdir -p "$ziel/$version"
eintrag() {
  cp "$quelle/$1" "$ziel/$version/$1"
  printf '    "%s": {\n      "size": %s,\n      "sha256": "%s"\n    }%s\n' "$1" "$(stat -f %z "$quelle/$1")" \
    "$(shasum -a 256 "$quelle/$1" | cut -d ' ' -f 1)" "$2"
}
{
  printf '{\n  "schema": 1,\n  "version": "%s",\n  "camera": "X-E5",\n  "firmware": "1.12",\n  "tested": false,\n  "files": {\n' "$version"
  eintrag FUREZ.BIN ,
  eintrag FUJIMOD.BIN ,
  eintrag marble_init.bin ''
  printf '  }\n}\n'
} >"$ziel/$version/paket.json"
echo "resources/oberflaeche/$version"
