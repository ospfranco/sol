#!/bin/sh
# Advisory mutation report (spec 0 § F): StrykerJS mutates the JS/TS lines in src/ changed
# since the merge base with <base-ref> (committed and uncommitted) and runs the unit tests
# (`bun test src`) against each mutant. Prints the score against the advisory 70% line;
# never fails on the score, only when Stryker itself can't run.
#
# Usage: ./scripts/mutation.sh [base-ref] [pathspec ...]
#   base-ref: default origin/main. pathspec: limit to these paths (default src/).
#   Example: ./scripts/mutation.sh 6b8ebd5 src/lib
#
# Stryker runs through bunx at a pinned version (no package.json change); bun is the test
# runner through Stryker's command runner. Report: build/mutation/report.html and .json.
# Config: scripts/stryker.config.json. Docs: docs/fork/e2e-step6.md.
set -u
cd "$(dirname "$0")/.." || exit 2
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

STRYKER_VERSION=10.2.0
THRESHOLD=70
OUT=build/mutation

base=${1:-origin/main}
[ $# -gt 0 ] && shift
[ $# -eq 0 ] && set -- src
merge_base=$(git merge-base "$base" HEAD) || { echo "mutation: no merge base with $base" >&2; exit 1; }

# Changed lines as Stryker's `file:start-end` ranges: added or modified lines in the
# working tree against the merge base (renamed files count as new: --no-renames), plus
# untracked files as a whole. Tests, test-mode code and generated files are left out
# (src/testing/ is the e2e bridge: no unit test can kill its mutants).
ranges=$({
  git diff -U0 --no-color --no-renames --diff-filter=AM "$merge_base" -- "$@" |
    awk '
      /^\+\+\+ / { file = substr($0, 7); next }
      /^@@/ {
        split($3, add, ",")
        start = substr(add[1], 2); count = (add[2] == "" ? 1 : add[2])
        if (count > 0) print file ":" start "-" (start + count - 1)
      }'
  git ls-files -o --exclude-standard -- "$@" | while IFS= read -r file; do
    lines=$(wc -l <"$file" | tr -d ' ')
    [ "$lines" -gt 0 ] && echo "$file:1-$lines"
  done
} |
  grep -E '^src/.*\.(js|jsx|ts|tsx):' |
  grep -vE '\.test\.(js|jsx|ts|tsx):|^src/testing/|\.d\.ts:' |
  paste -sd, -)

if [ -z "$ranges" ]; then
  echo "mutation: no changed JS/TS lines in $* since $(git rev-parse --short "$merge_base") ($base)"
  exit 0
fi

echo "== mutating changed lines since $(git rev-parse --short "$merge_base") ($base): $(echo "$ranges" | tr ',' '\n' | cut -d: -f1 | sort -u | tr '\n' ' ')"
mkdir -p "$OUT"
# Stryker removes its sandbox when it finishes. If the run is stopped, this removes it once
# Stryker has exited (sh runs a trap only after the command in progress), because the root
# tsconfig would type-check the instrumented copies under build/.
trap 'rm -rf "$OUT/stryker-tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
start=$(date +%s)
rm -f "$OUT/report.json" # a report from an earlier run must not pass the check below
bunx "@stryker-mutator/core@$STRYKER_VERSION" run scripts/stryker.config.json --mutate "$ranges" >"$OUT/stryker.log" 2>&1
rc=$?
secs=$(($(date +%s) - start))
if [ $rc -ne 0 ] || [ ! -f "$OUT/report.json" ]; then
  tail -30 "$OUT/stryker.log"
  echo "mutation: Stryker could not run (exit $rc; log: $OUT/stryker.log)" >&2
  exit 1
fi
# The clear-text table (per file: score, killed, survived, ...).
awk '/% Mutation score/ { print prev; on = 1 } on && !/\|/ { exit } on { print } { prev = $0 }' "$OUT/stryker.log"

# Score over the mutants the tests could judge (killed or timed out out of those plus
# survived and uncovered), as Stryker computes it.
# shellcheck disable=SC2016 # JavaScript, not shell
bun -e '
const report = JSON.parse(await Bun.file(process.argv[1]).text());
const count = {};
for (const file of Object.values(report.files)) for (const m of file.mutants) count[m.status] = (count[m.status] ?? 0) + 1;
const detected = (count.Killed ?? 0) + (count.Timeout ?? 0);
const valid = detected + (count.Survived ?? 0) + (count.NoCoverage ?? 0);
const threshold = Number(process.argv[2]);
const score = valid === 0 ? null : (100 * detected) / valid;
console.log(`mutants: ${JSON.stringify(count)}`);
if (score === null) console.log("mutation score: n/a (no valid mutants)");
else console.log(`mutation score: ${score.toFixed(1)}% (advisory ${threshold}%: ${score >= threshold ? "met" : "BELOW"})`);
' "$OUT/report.json" "$THRESHOLD"
echo "report: $OUT/report.html ($secs s)"
exit 0
