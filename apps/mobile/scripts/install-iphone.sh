#!/bin/sh
# Builds the app and puts it on an iPhone over the network, without a cable and without opening Xcode.
#
#   scripts/install-iphone.sh            build, check, install
#   scripts/install-iphone.sh build      build and check only
#   scripts/install-iphone.sh install    install what was built last
#
# It needs an Apple developer team in Xcode and an iPhone that Xcode has paired once. Which ones is nobody else's
# business: they come from the environment or from .device.local beside package.json, which git ignores:
#
#   FUREZ_TEAM=…      the team's ten characters
#   FUREZ_DEVICE=…    identifier or name from `xcrun devicectl list devices`
#   FUREZ_BUILD=…     where the build goes (default: a folder under $TMPDIR)
#   FUREZ_SWITCH=1    with the switch for the simulated camera in the settings; it is off until someone turns it on
set -eu
cd "$(dirname "$0")/.."
# shellcheck disable=SC1091
[ ! -f .device.local ] || . ./.device.local
: "${FUREZ_TEAM:?which developer team? See the head of this script}"
out=${FUREZ_BUILD:-${TMPDIR:-/tmp}/furez-iphone}
app=$out/Build/Products/Release-iphoneos/FUREZ.app
export EXPO_NO_TELEMETRY=1 COCOAPODS_DISABLE_STATS=1

build() {
  [ -d ios ] || npx expo prebuild --platform ios --no-install
  [ -d ios/Pods ] || (cd ios && pod install)
  mkdir -p "$out"
  # Xcode's own steps see nothing of this shell.
  {
    echo "export NODE_BINARY=$(command -v node)"
    [ "${FUREZ_SWITCH:-}" != 1 ] || echo 'export EXPO_PUBLIC_SIMULATED_CAMERA=1'
  } >ios/.xcode.env.local
  # -S: the linker would write down where every source file lies.
  if ! nice -n 12 xcodebuild build -workspace ios/FUREZ.xcworkspace -scheme FUREZ -configuration Release \
    -destination 'generic/platform=iOS' -derivedDataPath "$out" -jobs "${FUREZ_JOBS:-3}" \
    -allowProvisioningUpdates DEVELOPMENT_TEAM="$FUREZ_TEAM" CODE_SIGN_STYLE=Automatic \
    OTHER_LDFLAGS='$(inherited) -Wl,-S' >"$out/build.txt" 2>&1; then
    grep -E 'error:|errSec|requires a|No profiles|No Account' "$out/build.txt" | sort -u | head -20
    echo "The build failed: $out/build.txt" >&2
    exit 1
  fi
}

value() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Info.plist"; }

# What has to be in an app that runs without this Mac, and what must not be.
check() {
  codesign --verify --deep --strict "$app"
  [ -s "$app/main.jsbundle" ] || { echo "The JavaScript is missing in the app" >&2; exit 1; }
  # Without a network `pod install` mixes ready-made and self-built parts of React: that builds, and never starts.
  missing=$(for binary in "$app/FUREZ" "$app"/Frameworks/*.framework; do
    [ ! -d "$binary" ] || binary=$binary/$(basename "$binary" .framework)
    otool -L "$binary" | sed -n 's|.*@rpath/\([^ ]*\) .*|\1|p'
  done | sort -u | while read -r library; do [ -e "$app/Frameworks/$library" ] || echo "$library"; done)
  [ -z "$missing" ] || { echo "Missing in the app, run pod install again: $missing" >&2; exit 1; }
  [ -n "$(value NSBluetoothAlwaysUsageDescription)" ]
  [ "$(value CADisableMinimumFrameDurationOnPhone)" = true ]
  if find "$app" -type f -exec grep -lE "$HOME|$(id -un)@" {} + | grep -vE 'embedded.mobileprovision|_CodeSignature'; then
    echo "These files name a folder of this Mac" >&2
    exit 1
  fi
  echo "Built and checked: $(value CFBundleIdentifier) $(value CFBundleShortVersionString)"
}

# The phone may sleep or be out: then this waits for it, and does nothing else meanwhile.
install() {
  : "${FUREZ_DEVICE:?which iPhone? See the head of this script}"
  until xcrun devicectl device install app --device "$FUREZ_DEVICE" "$app" >"$out/install.txt" 2>&1; do
    grep -qiE 'not connected|unavailable|could not be found|timed out|unable to connect|tunnel|reachable|locked' \
      "$out/install.txt" || { cat "$out/install.txt" >&2; exit 1; }
    sleep 60
  done
  echo "Installed"
}

case ${1:-all} in
  build) build && check ;;
  install) check && install ;;
  all) build && check && install ;;
  *) sed -n '2,18p' "$0"; exit 2 ;;
esac
