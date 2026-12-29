#!/bin/sh
# The checks a change must pass before its PR: tests, types, lint on changed files, a few rules, debug
# build, the whole e2e suite.
# Usage: ./scripts/check.sh [--no-build]
#   --no-build: without the debug build, and with the E2E app that is there, if any.
# The last line names what didn't run.
set -u
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
fail=0
build=1
not_run=""   # what the last line must say
unset SOL_E2E_APP   # the app in build/, no other
for arg in "$@"; do
  case $arg in
    --no-build) build=0 ;;
    *) echo "usage: $0 [--no-build]"; exit 2 ;;
  esac
done

echo "== bun test"
bun test src || fail=1
echo "== tests of the e2e tooling"; bun test e2e/tools --path-ignore-patterns= || fail=1
echo "== native tests"; ./scripts/native-tests.sh || fail=1

echo "== typecheck"
bunx tsc --noEmit || fail=1

echo "== typecheck e2e"
bunx tsc -p e2e || fail=1

echo "== biome lint (changed files vs origin/main)"
if base=$(git merge-base origin/main HEAD); then
  changed=$(git diff --name-only --diff-filter=ACMR "$base" -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts')
else
  echo "no common commit with origin/main, so nothing to compare with: fetch it first"; fail=1; changed=""
fi
if [ -n "$changed" ]; then
  # shellcheck disable=SC2086
  bunx biome lint --diagnostic-level=error $changed || fail=1
else
  echo "no changed source files"
fi

echo "== rules for the test mode and the e2e tests"
./scripts/e2e-rules.sh || fail=1

if [ $build -eq 1 ]; then
  echo "== debug build"
  log=build/check-build.log
  mkdir -p build
  if xcodebuild -workspace macos/sol.xcworkspace -scheme debug -configuration Debug \
      -derivedDataPath build -allowProvisioningUpdates build >"$log" 2>&1; then
    echo "BUILD SUCCEEDED"
  else
    grep -E "error:" "$log" | grep -v "CoreSimulator\|CoreDevice" | sort -u | head -20
    echo "BUILD FAILED (full log: $log)"
    fail=1
  fi

  # The debug binaries must not contain the bridge (the flag check above covers Release).
  echo "== no test bridge in the debug build"
  symbols=$(nm build/Build/Products/Debug/sol-debug.app/Contents/MacOS/* 2>/dev/null)
  if ! echo "$symbols" | grep -q HotKeyManager; then
    echo "could not read the debug build's symbols"; fail=1
  elif echo "$symbols" | grep -q E2EBridge; then
    echo "E2EBridge symbols found in the debug build"; fail=1
  else
    echo "ok"
  fi
else
  not_run="the debug build and its check for the bridge"
fi

echo "== e2e tests"
app=build/Build/Products/E2E
if [ $build -eq 1 ]; then
  if ./scripts/e2e-build.sh; then ./scripts/e2e-run.sh || fail=1
  else fail=1; not_run="the e2e tests (their app didn't build)"
  fi
elif [ ! -d $app/sol-e2e.app ]; then
  not_run="$not_run; the e2e tests (no E2E app: ./scripts/e2e-build.sh builds one)"
else
  [ "$(./scripts/e2e-sources.sh)" = "$(cat $app/sources 2>/dev/null)" ] ||
    not_run="$not_run; the e2e tests on these sources (the E2E app is built from others)"
  ./scripts/e2e-run.sh --old-app || fail=1
fi
result="all checks passed"
[ -z "$not_run" ] || result="the other checks passed"
[ $fail -eq 0 ] || result="checks failed"
echo "== $result${not_run:+; NOT run: $not_run}"
exit $fail
