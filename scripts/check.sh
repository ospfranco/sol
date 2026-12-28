#!/bin/sh
# The checks a change must pass before its PR: tests, types, lint on changed files, debug build.
# Usage: ./scripts/check.sh [--no-build] [--full] [--prove] [--base <ref>]
#   --no-build: without the debug build, and with the E2E app that is there; without one no e2e test
#   runs, which the last line says. --full: every e2e test (fails if none can run).
#   --prove: also the red→green proof of the new or changed e2e tests (scripts/e2e-prove.sh; it
#   needs a clean tree). --base: what the affected tests and the proof compare with.
set -u
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
TSC_BASELINE=0   # type errors allowed
fail=0
build=1; full=0; prove=0
e2e_ran=1
for arg in "$@"; do
  case $arg in --no-build) build=0 ;; --full) full=1 ;; --prove) prove=1 ;; esac
done
if [ $prove -eq 1 ] && [ -n "$(git status --porcelain)" ]; then
  echo "--prove needs a clean working tree: commit first (the proof compares commits)"; exit 2
fi

echo "== bun test"
bun test src || fail=1
echo "== native tests"; ./scripts/native-tests.sh || fail=1

echo "== typecheck (baseline $TSC_BASELINE errors)"
errors=$(bunx tsc --noEmit 2>&1 | grep -c "error TS")
echo "$errors type errors"
[ "$errors" -gt "$TSC_BASELINE" ] && { bunx tsc --noEmit 2>&1 | grep "error TS"; fail=1; }

echo "== typecheck e2e"
bunx tsc -p e2e || fail=1

echo "== biome lint (changed files vs origin/main)"
changed=$(git diff --name-only --diff-filter=ACMR origin/main...HEAD -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts'; git diff --name-only --diff-filter=ACMR -- 'src/*.ts' 'src/*.tsx' 'e2e/*.ts')
changed=$(echo "$changed" | sort -u | grep . || true)
if [ -n "$changed" ]; then
  # shellcheck disable=SC2086
  bunx biome lint --diagnostic-level=error $changed || fail=1
else
  echo "no changed source files"
fi

# The e2e test bridge is compiled only into the E2E build: SOL_E2E must be set in the E2E
# configuration only.
echo "== SOL_E2E only in the E2E configuration"
e2e_flag_configs=$(awk '/isa = XCBuildConfiguration/ { flag = 0 } /SOL_E2E/ { flag = 1 }
  /name = / && flag { gsub(/[;\t ]/, ""); print; flag = 0 }' macos/sol.xcodeproj/project.pbxproj | sort -u)
if [ "$e2e_flag_configs" = "name=E2E" ]; then
  echo "ok"
else
  echo "SOL_E2E set outside the E2E configuration: $e2e_flag_configs"; fail=1
fi

# e2e tests wait by polling through the driver, drive Sol only through it (never src/, so a
# native rewrite can run them too) and never assert on its debug `state` (spec 0, step 2).
echo "== e2e tests: no sleeps, no src/ imports, no state"
e2e_tests=$(find e2e -name '*.ts' -not -path 'e2e/driver/*' -not -path '*/node_modules/*')
e2e_bad=0
# shellcheck disable=SC2086
if grep -nE 'setTimeout|setInterval|Bun\.sleep|(^|[^A-Za-z0-9_.])sleep\(' $e2e_tests; then
  echo "sleeps in e2e tests: wait with the driver's expectations or waitFor instead"; e2e_bad=1
fi
if grep -rnE "(from|import|require\() *\(?[\"'](\.\./)*src/|[\"']\.\./+src[\"'/]" e2e --include='*.ts'; then
  echo "e2e/ imports src/: tests and the driver see Sol only through the protocol"; e2e_bad=1
fi
# shellcheck disable=SC2086
if grep -nE "debugState|[\"'\`]state[\"'\`]" $e2e_tests; then
  echo "e2e tests use the debug state dump: assert on the tree, clipboard or effects"; e2e_bad=1
fi
[ $e2e_bad -eq 0 ] && echo "ok" || fail=1
echo "== e2e gates"; ./scripts/e2e-gates.sh || fail=1  # Fork: anti-flake gates (docs/fork/e2e-step5.md)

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
fi

./scripts/test-affected.sh --check "$@"  # affected e2e tests, burn-in of unproven ones (spec 0 § D)
case $? in
  0) ;;
  3) e2e_ran=0; [ $full -eq 0 ] || fail=1 ;;  # no E2E app to test
  *) fail=1 ;;
esac
if [ $prove -eq 1 ]; then  # red→green proof (spec 0 § F); check.sh's other arguments are its own
  for arg in "$@"; do shift; [ "$arg" = --prove ] || set -- "$@" "$arg"; done
  ./scripts/e2e-prove.sh "$@" || fail=1
fi
result="all checks passed"
[ $e2e_ran -eq 1 ] || result="the other checks passed"
[ $fail -eq 0 ] || result="checks failed"
[ $e2e_ran -eq 1 ] || result="$result; the e2e tests did NOT run (no E2E app: ./scripts/e2e-build.sh builds one)"
echo "== $result"
exit $fail
