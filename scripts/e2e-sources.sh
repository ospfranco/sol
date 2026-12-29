#!/bin/sh
# Prints a hash of everything the E2E app is built from, uncommitted and new files included.
# e2e-build.sh keeps it next to the app; e2e-run.sh compares it, so an old app can't pass for this one.
cd "$(dirname "$0")/.." || exit 1
export LC_ALL=C
git ls-files -z --cached --others --exclude-standard -- src macos patches index.js app.json package.json \
  bun.lock babel.config.js metro.config.js tailwind.config.js ':!*.test.*' |
  xargs -0 shasum 2>/dev/null | sort | shasum | cut -d' ' -f1
