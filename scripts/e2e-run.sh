#!/bin/sh
# One e2e run as the gate and the burn-in run it: sweeps config roots abandoned by killed runs,
# runs the test files side by side, each one's tests in random order with a printed seed and no
# retries, runs quarantined tests
# (e2e/quarantine.json) apart and non-blocking, leaves failure artifacts and a JUnit report in
# build/e2e-artifacts/<run>/, and records what passed and failed in the stability ledger.
# Details: e2e/tools/run.ts, docs/fork/e2e-step5.md.
# Usage: ./scripts/e2e-run.sh [--seed N] [--parallel N] [--quarantine FILE] [--artifacts DIR] [bun test args …]
#   ./scripts/e2e-run.sh                                    # the whole suite (e2e)
#   ./scripts/e2e-run.sh --seed 1234                         # the same order as run 1234
#   ./scripts/e2e-run.sh --parallel 1                        # one file at a time
#   ./scripts/e2e-run.sh e2e/characterization/search.test.ts -t @smoke
set -u
cd "$(dirname "$0")/.."
exec bun e2e/tools/run.ts "$@"
