#!/bin/sh
# The checks a change must pass before its PR: tests, types, lint, a few rules, the Release build and the
# whole e2e suite.
# Usage: ./scripts/check.sh [--native | --no-build | --no-mac]
#   The Release build runs only when native code changed since origin/main; --native: always.
#   --no-build: without the builds, and with the E2E app that is there.
#   --no-mac: only what runs without a Mac, as on pull requests in CI (.github/workflows/ci.yml).
# The last line names what didn't run, and says so when the Release build wasn't needed.
set -u
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
unset SOL_E2E_APP   # the app in build/, no other
native=auto
build=1
mac=1
usage="usage: $0 [--native | --no-build | --no-mac]"
[ $# -le 1 ] || { echo "$usage"; exit 2; }
case ${1:-} in
  "") ;;
  --native) native=yes ;;
  --no-build) build=0 ;;
  --no-mac) mac=0 ;;
  *) echo "$usage"; exit 2 ;;
esac
fail=0
not_run=""   # what the last line must say
not_needed=""   # why there was no Release build
logs=build/check
rm -rf "$logs"
mkdir -p "$logs"

# part <name> <command...>: starts a check next to the others. `parts` waits for them all and shows of
# each the last line, or everything when it failed.
names=""
part() {
  name=$1; shift
  names="$names $name"
  { "$@" >"$logs/$name.log" 2>&1; echo $? >"$logs/$name.status"; } &
}
parts() {
  wait
  for name in $names; do
    if [ "$(cat "$logs/$name.status" 2>/dev/null)" = 0 ]; then
      echo "== $name: ok  $(grep . "$logs/$name.log" | tail -1)"
    else
      echo "== $name: FAILED"; cat "$logs/$name.log"; fail=1
    fi
  done
}

part unit-tests bun test src
part tooling-tests bun test e2e/tools --path-ignore-patterns=
[ $mac -eq 0 ] || part native-tests ./scripts/native-tests.sh
part types bunx tsc --noEmit
part types-e2e bunx tsc -p e2e
part lint bunx biome lint --diagnostic-level=error
part rules ./scripts/e2e-rules.sh
parts

if [ $mac -eq 0 ]; then
  [ $fail -eq 0 ] && echo "== the checks that need no Mac passed" || echo "== checks failed"
  exit $fail
fi

# The native files, and the script that builds them, that differ from origin/main, uncommitted and new ones included.
native_changes() {
  base=$(git merge-base origin/main HEAD) || { echo "unknown: no origin/main"; return; }
  set -- macos patches package.json bun.lock scripts/install-local.sh
  git diff --name-only "$base" -- "$@" || echo "unknown: git diff failed"
  git ls-files --others --exclude-standard -- "$@"
}

# The test bridge is compiled only into the E2E build. Its class name is in the binary, stripped or not.
has_bridge() { LC_ALL=C grep -rqa E2EBridge "$1/Contents/MacOS"; }

release_built=0
if [ $build -eq 0 ]; then
  not_run="the Release build and its check for the bridge"
elif [ $native = auto ] && [ -z "$(native_changes)" ]; then
  not_needed="no native change since origin/main (--native builds)"
  echo "== Release build: skipped, $not_needed"
else
  echo "== Release build"
  if ./scripts/install-local.sh --build-only; then release_built=1; else fail=1; fi
fi

echo "== e2e tests"
products=build/Build/Products
if [ $build -eq 0 ]; then
  if [ -d $products/E2E/sol-e2e.app ]; then
    [ "$(./scripts/e2e-sources.sh)" = "$(cat $products/E2E/sources 2>/dev/null)" ] ||
      not_run="$not_run; the e2e tests on these sources (the E2E app is built from others)"
    ./scripts/e2e-run.sh --old-app || fail=1
  else
    not_run="$not_run; the e2e tests (no E2E app: ./scripts/e2e-build.sh builds one)"
  fi
elif ./scripts/e2e-build.sh; then
  ./scripts/e2e-run.sh || fail=1
  if [ $release_built -eq 1 ]; then
    echo "== no test bridge in the Release build"
    has_bridge $products/Release/Sol.app
    if [ $? -ne 1 ]; then
      echo "E2EBridge found in the Release build, or it can't be read"; fail=1
    elif ! has_bridge $products/E2E/sol-e2e.app; then
      echo "E2EBridge not found in the E2E app either: this check no longer sees it"; fail=1
    else
      echo "ok"
    fi
  fi
else
  not_run="the e2e tests (their app didn't build)"; fail=1
fi

result="all checks passed"
[ -z "$not_run" ] || result="the other checks passed"
[ $fail -eq 0 ] || result="checks failed"
echo "== $result${not_run:+; NOT run: $not_run}${not_needed:+; Release build skipped: $not_needed}"
exit $fail
