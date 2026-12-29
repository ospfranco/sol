#!/bin/sh
# Shows that the e2e tests can fail: each patch in e2e/sabotage/ breaks one behaviour, and the suite
# must catch it. The suite without a patch runs first and must be green, or red would mean nothing.
# Usage: ./scripts/sabotage.sh [patch ...]   (names in e2e/sabotage/ or paths; default: all)
#
# CAUGHT: a test failed. SURVIVED: none did. ERROR: no verdict (the patch doesn't apply or build, or the
# run broke without a failing test, as when only a worker crashed). Exits 1 unless all are caught.
# Needs a clean tree and puts the sources back after each build and on every exit. Builds in build/, so
# the E2E app is removed at the end. Logs: build/sabotage/.
#
# On 2026-12-28, main c314d4e, on a busy Mac, all 14 were caught (tests failing of 217):
#   config-root-ignored 14, confirm-skipped 22, copied-result-with-query 10, down-does-not-move 7,
#   emoji-mode-missing 10, enter-not-swallowed 145, escape-does-not-hide 7, item-shortcut-ignored 9,
#   no-results-row-missing 14, no-web-search-fallback 15, onhide-not-emitted 17, quick-link-not-saved 4,
#   three-digits-read-as-decimals 2, usage-not-ranked 4.
# bookmark-ids-by-place is newer: it was run against bookmarks.test.ts only.
set -u
cd "$(dirname "$0")/.." || exit 2
logs=build/sabotage
app=build/Build/Products/E2E/sol-e2e.app
applied=""
built=0

die() { echo "sabotage: $*" >&2; exit 2; }

restore() {
  [ -n "$applied" ] || return 0
  git apply --numstat "$applied" | cut -f3 | xargs git checkout -q HEAD --
  [ -z "$(git status --porcelain)" ] || return 1
  applied=""
}

cleanup() {
  trap '' INT TERM HUP
  restore || { echo "sabotage: could not restore the sources:" >&2; git status --short >&2; exit 2; }
  [ $built -eq 0 ] || rm -rf "$app"
}
# On a Ctrl-C the build or test run gets it too; the shell gets here once that has ended.
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

[ -z "$(git status --porcelain)" ] || die "the working tree isn't clean: commit first"
[ $# -gt 0 ] || set -- e2e/sabotage/*.patch
for patch in "$@"; do
  shift
  [ -f "$patch" ] || patch=e2e/sabotage/${patch%.patch}.patch
  [ -f "$patch" ] || die "no such patch: $patch"
  # restore() can only put changed files back
  [ -z "$(git apply --summary "$patch" 2>/dev/null)" ] ||
    die "$patch adds, deletes, renames or changes the mode of a file: a patch may only change contents"
  set -- "$@" "$patch"
done

# The suite on the app just built, whatever the sources are now. Sets $failed, the number of failing tests.
suite() {
  SOL_E2E_APP=$PWD/$app/Contents/MacOS/sol-e2e \
    ./scripts/e2e-run.sh --artifacts "$PWD/$logs/$1" >"$logs/$1.test.log" 2>&1
  status=$?
  failed=$(grep '^  failed: ' "$logs/$1.test.log" | grep -vc '(worker crashed)')
  return $status
}

rm -rf "$logs"
mkdir -p "$logs"
echo "== without a patch"
built=1
./scripts/e2e-build.sh || die "the build without a patch failed"
suite unpatched || die "the suite without a patch isn't green: $logs/unpatched.test.log"
grep '^e2e run' "$logs/unpatched.test.log"

table=""
missed=0
for patch in "$@"; do
  name=$(basename "$patch" .patch)
  echo "== $name"
  start=$(date +%s)
  applied=$patch
  if ! git apply "$patch"; then
    applied=""   # git apply changes all or nothing
    result="ERROR: doesn't apply"
  elif ! ./scripts/e2e-build.sh; then
    result="ERROR: doesn't build"
  else
    restore || die "could not restore the sources after $name"
    if suite "$name"; then result="SURVIVED"
    elif [ "$failed" -gt 0 ]; then result="CAUGHT: $failed failing"
    else result="ERROR: no test failed, but the run did"
    fi
  fi
  restore || die "could not restore the sources after $name"
  case $result in CAUGHT*) ;; *) missed=$((missed + 1)) ;; esac
  echo "$result"
  table="$table$(printf '%-32s %-40s %4s s' "$name" "$result" $(($(date +%s) - start)))
"
done

echo
printf '%s' "$table"
echo "== $(($# - missed)) of $# caught"
[ $missed -eq 0 ]
