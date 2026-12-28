#!/bin/sh
# Prepares a clone or git worktree of this fork for building. Idempotent.
# Usage (from the worktree): ./scripts/worktree-setup.sh
set -e
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

./scripts/setup.sh

# gh must open PRs on the fork, never on upstream (ospfranco/sol is public).
# It needs a sign-in, so without gh or a token there is nothing to set yet.
if gh auth token --hostname github.com >/dev/null 2>&1; then
  gh repo set-default weaselandfox/sol >/dev/null 2>&1 || echo "warning: run 'gh repo set-default weaselandfox/sol'"
fi

bun install --frozen-lockfile >/dev/null
echo "bun install: ok"

(cd macos && pod install >/dev/null)
# Another CocoaPods version rewrites the COCOAPODS line: keep the committed lock, sync the manifest.
if ! git diff --quiet -- macos/Podfile.lock; then
  git checkout -- macos/Podfile.lock
fi
cp macos/Podfile.lock macos/Pods/Manifest.lock
echo "pod install: ok"
