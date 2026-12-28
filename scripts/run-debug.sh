#!/bin/sh
# Builds this worktree's debug app with the JS bundled in (no Metro needed) and runs it.
# Only one Sol may run at a time: all builds share ~/.config/sol and the global hotkeys.
# This quits any other running Sol (debug or installed) first; reopen yours afterwards.
set -e
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

xcodebuild -workspace macos/sol.xcworkspace -scheme debug -configuration Debug \
  -derivedDataPath build -allowProvisioningUpdates build -quiet
app=build/Build/Products/Debug/sol-debug.app

osascript -e 'quit app id "com.ospfranco.sol.debug"' 2>/dev/null || true
osascript -e 'quit app id "com.ospfranco.sol"' 2>/dev/null || true
sleep 1
open "$app"
echo "running $app ($(git rev-parse --abbrev-ref HEAD))"
