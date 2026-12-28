#!/bin/bash
# The build phase "Bundle JavaScript and images": Metro's bundle and its images, into the app.
# Xcode runs it on every build. In Debug too: the app falls back on this bundle without Metro.
# Build settings: USE_HERMES=true compiles the bundle to Hermes bytecode, which loads faster than
# source (Release); BUNDLE_CONFIG is another Metro config (the E2E build's).
#
# Instead of React Native's react-native-xcode.sh, which throws Metro's cache away every time. What
# Metro transformed is kept in build/metro-cache (metro.config.js says how that stays correct), but
# not its list of files: that goes by their dates, and a package manager may keep a file's date.
set -e
cd "$(dirname "$0")/.."

# Xcode doesn't have the shell's PATH; `pod install` notes in .xcode.env.local where node is.
for env in macos/.xcode.env macos/.xcode.env.local; do
  if [ -f "$env" ]; then source "$env"; fi
done
if [ ! -x "$NODE_BINARY" ]; then
  echo "error: node not found: run pod install in macos/, or set NODE_BINARY in macos/.xcode.env.local" >&2
  exit 1
fi

cache=build/metro-cache
rm -rf "$cache/file-map"
if [ -d "$cache" ]; then find "$cache" -type f -mtime +14 -delete; fi

resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
dev=false
if [ "$CONFIGURATION" = Debug ]; then dev=true; fi

bundle="$resources/main.jsbundle"
options=()
if [ "$USE_HERMES" = true ]; then
  bundle="$DERIVED_FILE_DIR/main.jsbundle"
  options=(--minify false) # hermesc does what a minifier does
fi

"$NODE_BINARY" node_modules/react-native/scripts/bundle.js bundle \
  --config "${BUNDLE_CONFIG:-$PWD/metro.config.js}" \
  --config-cmd "'$NODE_BINARY' node_modules/react-native/cli.js config" \
  --entry-file index.js \
  --platform macos \
  --dev "$dev" \
  --bundle-output "$bundle" \
  --assets-dest "$resources" \
  "${options[@]}"

if [ "$USE_HERMES" = true ]; then
  "$PODS_ROOT/hermes-engine/destroot/bin/hermesc" -emit-binary -O -w \
    -out "$resources/main.jsbundle" "$bundle"
fi
