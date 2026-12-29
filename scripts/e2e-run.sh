#!/bin/sh
# Runs the e2e tests against the app of ./scripts/e2e-build.sh: files side by side, each one's tests in
# random order (the seed is printed). Failures leave artifacts in build/e2e-artifacts/<run>/.
# Usage: ./scripts/e2e-run.sh [options] [bun test arguments: files, -t <pattern>]
#   ./scripts/e2e-run.sh                       # the whole suite
#   ./scripts/e2e-run.sh --seed 1234           # the order of that run again
#   ./scripts/e2e-run.sh --repeat 20 e2e/characterization/search.test.ts   # 20 times: is it flaky?
# --parallel N: files at once. --timeout MS: per test. --artifacts DIR: another folder.
# bun's own flags with a value need the form --flag=value; -t, --test-name-pattern and --rerun-each also
# take it as the next argument.
# --old-app: also when the app isn't built from the sources as they are.
# More: docs/fork/testing.md; the code: e2e/tools/run.ts.
set -u
cd "$(dirname "$0")/.."
exec bun e2e/tools/run.ts "$@"
