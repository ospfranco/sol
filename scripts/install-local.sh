#!/bin/sh
# Builds this fork (Release) and installs it as /Applications/Sol.app.
# Same bundle id as upstream Sol, so settings carry over. The previous app goes
# to the Trash. macOS asks again for Accessibility etc. after the first install,
# because the build is signed with your own certificate.
# Usage: ./scripts/install-local.sh [--build-only]   (log in build/install-local.log)
#   --build-only: build and check the app, but don't install it or touch the running one.
set -e

# The errors in xcodebuild's log, in its order: compiler, script and linker errors with their
# cause. Without the lines Swift draws under an error, which repeat it, and without "failed with
# exit code 0", Xcode's noise about commands that succeeded.
build_errors() {
  grep -E \
      -e '^[^ 0-9|].*: (fatal )?error:' -e '^(error|[A-Za-z]*Error)[: ]' \
      -e '^ld: ' -e '^Undefined symbols' -e '^duplicate symbol' -e '^ +".*", referenced from:' "$1" |
    grep -v -e CoreSimulator -e CoreDevice -e 'failed with exit code 0' -e '^ld: warning' |
    awk '!seen[$0]++' | head -20
}

cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8

build_only=0
for arg in "$@"; do
  case $arg in
    --build-only) build_only=1 ;;
    *) echo "unknown argument: $arg (usage: $0 [--build-only])" >&2; exit 2 ;;
  esac
done

mkdir -p build
log=build/install-local.log
echo "building Sol (Release, log: $log)"
if ! xcodebuild -workspace macos/sol.xcworkspace -scheme release -configuration Release \
    -destination 'platform=macOS,arch=arm64' ARCHS=arm64 \
    -derivedDataPath build -allowProvisioningUpdates build >"$log" 2>&1; then
  errors=$(build_errors "$log")
  [ -n "$errors" ] || errors=$(tail -20 "$log")
  echo "$errors" >&2
  echo "BUILD FAILED, nothing installed (full log: $log)" >&2
  exit 1
fi
app=build/Build/Products/Release/Sol.app
[ -d "$app" ] || { echo "build output not found: $app" >&2; exit 1; }

# With get-task-allow any program of the user can debug Sol, and so use the access macOS gives it.
# Xcode adds it to a development signature unless CODE_SIGN_INJECT_BASE_ENTITLEMENTS is NO.
codesign --verify --deep --strict "$app" ||
  { echo "the build's signature is not valid, nothing installed" >&2; exit 1; }
entitlements=$(codesign -d --entitlements - --xml "$app" 2>/dev/null)
case $entitlements in
  "") echo "could not read the build's entitlements, nothing installed" >&2; exit 1 ;;
  *get-task-allow*) echo "the build allows debugging (get-task-allow), nothing installed" >&2; exit 1 ;;
esac

if [ $build_only -eq 1 ]; then
  echo "built and checked, not installed: $app"
  exit 0
fi

osascript -e 'quit app id "com.ospfranco.sol"' 2>/dev/null || true
sleep 1
if [ -d /Applications/Sol.app ]; then
  mv /Applications/Sol.app "$HOME/.Trash/Sol $(date +%Y-%m-%d-%H%M%S).app"
fi
cp -R "$app" /Applications/Sol.app
open /Applications/Sol.app
echo "installed $(defaults read /Applications/Sol.app/Contents/Info.plist CFBundleShortVersionString) from $(git rev-parse --short HEAD)"
