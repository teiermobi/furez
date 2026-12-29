#!/bin/sh
# Walks through the whole app in simulators that nobody sees, with the simulated camera, and keeps the pictures.
#
#   e2e/run.sh <FUREZ.app> <folder> [<simulator> ...]
#
# The app has to be built for the simulator with EXPO_PUBLIC_SIMULATED_CAMERA=1 (README.md). Every simulator runs in
# German and in English, all of them at the same time. ONLY=testCamera runs one part.
set -eu
app=$1
out=$2
shift 2
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
cp "$here/morning-walk.fujirecipe" "$out"
[ -d "$out/Tour.xcodeproj" ] || ruby "$here/make-project.rb" "$out"
nice -n 12 xcodebuild build-for-testing -quiet -project "$out/Tour.xcodeproj" -scheme Tour -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/dd" -jobs 3 ARCHS=arm64

walk() {
  device=$1
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl addmedia "$device" "$here/../assets/samples/portrait.jpg"
  for language in ${LANGUAGES:-de en}; do
    shots="$out/$(echo "$device" | tr ' ' '-')-$language"
    mkdir -p "$shots"
    : >"$shots/log.txt"
    for part in ${ONLY:-testRecipes testDial testInstrument testDiagonals testNew testAdd testFile testOwnPhoto testSettings testCamera testPhotos testPhotosAway testPhotosBreak testPhotosGone testNoBluetooth}; do
      # Every part begins with the recipes the app brings along.
      xcrun simctl uninstall "$device" io.github.teiermobi.furez || true
      xcrun simctl install "$device" "$app"
      rm -rf "$shots/$part.xcresult"
      if [ "$part" = testFilm ]; then
        xcrun simctl io "$device" recordVideo --codec h264 --force "$shots/film.mp4" 2>/dev/null &
        film=$!
      fi
      [ "$part" != testFile ] || (sleep 20 && xcrun simctl openurl "$device" "file://$out/morning-walk.fujirecipe") &
      TEST_RUNNER_SHOTS=$shots TEST_RUNNER_LANGUAGE=$language xcodebuild test-without-building \
        -project "$out/Tour.xcodeproj" -scheme Tour -destination "platform=iOS Simulator,name=$device" \
        -derivedDataPath "$out/dd" -resultBundlePath "$shots/$part.xcresult" \
        "-only-testing:Tour/Tour/$part" >"$shots/part.txt" 2>&1 && echo "$device $language $part: ok" || {
        echo "$device $language $part: failed"
        grep -E 'error:|fehlt' "$shots/part.txt" | sort -u | head -5
      }
      [ "$part" != testFilm ] || kill -INT "$film"
      cat "$shots/part.txt" >>"$shots/log.txt"
      if [ "$part" = testFrames ]; then
        cp "$(xcrun simctl get_app_container "$device" io.github.teiermobi.furez data)/Documents/frames.json" "$shots"
      fi
    done
  done
}

for device in "$@"; do walk "$device" & done
wait
