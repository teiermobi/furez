#!/bin/sh
# Walks through the whole app in simulators that nobody sees, with the simulated camera, and keeps the pictures.
#
#   e2e/run.sh <FUREZ.app> <folder> [<simulator> ...]
#
# The app has to be built for the simulator with EXPO_PUBLIC_SIMULATED_CAMERA=1 and EXPO_PUBLIC_SIMULATED_COLLECTION=1
# (README.md). Every simulator runs in German and in English, all of them at the same time. ONLY=testCamera runs one part.
set -eu
app=$1
out=$2
shift 2
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
cp "$here/morning-walk.fujirecipe" "$out"
node "$here/many.mjs" "$here/morning-walk.fujirecipe" >"$out/many.fujirecipe"
[ -d "$out/Tour.xcodeproj" ] || ruby "$here/make-project.rb" "$out"
nice -n 12 xcodebuild build-for-testing -quiet -project "$out/Tour.xcodeproj" -scheme Tour -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/dd" -jobs 3 ARCHS=arm64

walk() {
  device=$1
  # A name can stand for several simulators, the number cannot.
  id=$(xcrun simctl list devices available | sed -n "s/^ *$device (\([0-9A-F-]*\)) .*/\1/p" | head -1)
  xcrun simctl bootstatus "$id" -b >/dev/null
  # Only one part looks into the library, and a new simulator takes long to open it.
  case " ${ONLY:-testOwnPhoto} " in
    *" testOwnPhoto "*) xcrun simctl addmedia "$id" "$here/../assets/samples/portrait.jpg" ;;
  esac
  for language in ${LANGUAGES:-de en}; do
    shots="$out/$(echo "$device" | tr ' ' '-')-$language"
    mkdir -p "$shots"
    : >"$shots/log.txt"
    for part in ${ONLY:-testRecipes testWipe testFlicks testViews testRecipe testEdge testSideways testTwoTaps testNew testCollection testTaken testAdd testFile testOwnPhoto testSettings testCamera testUpdate testPhotos testPhotosAway testPhotosBreak testPhotosGone testNoBluetooth testKnown testOff testInMenu testHindered testPhotosRefused testUpdateOff testArrivals}; do
      # Every part begins with the recipes the app brings along.
      xcrun simctl uninstall "$id" io.github.teiermobi.furez || true
      xcrun simctl install "$id" "$app"
      rm -rf "$shots/$part.xcresult"
      if [ "$part" = testFilm ]; then
        xcrun simctl io "$id" recordVideo --codec h264 --force "$shots/film.mp4" 2>/dev/null &
        film=$!
      fi
      case $part in
        testFile) file=morning-walk ;;
        testFlicks | testFramesList) file=many ;;
        *) file= ;;
      esac
      # The file comes in from outside once the app is there, however long a busy Mac takes for that.
      [ -z "$file" ] || (
        tries=0
        until xcrun simctl spawn "$id" launchctl list | grep -q 'UIKitApplication:io.github.teiermobi.furez\['; do
          tries=$((tries + 1))
          [ "$tries" -lt 90 ] || exit 0
          sleep 1
        done
        sleep 10
        xcrun simctl openurl "$id" "file://$out/$file.fujirecipe"
      ) &
      TEST_RUNNER_SHOTS=$shots TEST_RUNNER_LANGUAGE=$language xcodebuild test-without-building \
        -project "$out/Tour.xcodeproj" -scheme Tour -destination "platform=iOS Simulator,id=$id" \
        -derivedDataPath "$out/dd" -resultBundlePath "$shots/$part.xcresult" \
        "-only-testing:Tour/Tour/$part" >"$shots/part.txt" 2>&1 && echo "$device $language $part: ok" || {
        echo "$device $language $part: failed"
        grep -E 'error:|fehlt' "$shots/part.txt" | sort -u | head -5
      }
      [ "$part" != testFilm ] || kill -INT "$film"
      cat "$shots/part.txt" >>"$shots/log.txt"
      case $part in
        testFrames*)
          cp "$(xcrun simctl get_app_container "$id" io.github.teiermobi.furez data)/Documents/frames.json" "$shots"
          ;;
      esac
    done
  done
}

for device in "$@"; do walk "$device" & done
wait
