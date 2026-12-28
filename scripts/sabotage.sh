#!/bin/sh
# Proves the e2e suite catches regressions (spec 0 § F): for each sabotage patch in
# e2e/sabotage/, apply it, build the E2E app, run the suite as the gate does
# (scripts/e2e-run.sh: random order, quarantined tests apart) and
# require at least one failing test; then restore the tree.
# The unpatched build runs first and must be green, or "red" would mean nothing.
#
# Usage: ./scripts/sabotage.sh [--no-lock] [--no-baseline] [patch ...]
#   patch: a name in e2e/sabotage/ (with or without .patch) or a path; default: all.
#   --no-lock: don't take the shared e2e lock (the caller holds it).
#   --no-baseline: skip the unpatched run (only while working on a patch: a red run
#     proves nothing unless the same build path was green without it).
#
# Sabotaged apps are built into build/sabotage/ (reused across patches, so only the first
# build is cold) and run through SOL_E2E_APP; build/Build/Products/E2E/ is never touched.
# Logs: build/sabotage/sabotage-logs/; each suite's run folder (JUnit, failure artifacts):
# build/sabotage/runs/<patch>/; both replaced on every run. Takes the shared lock as
# scripts/e2e-burnin.sh does. Exits non-zero if a patch fails to apply or build, turns
# nothing red, or the unpatched build isn't green. A patch whose comment has a line
# `Known survivor: <reason>` is expected to stay green (no black-box test can catch it): it
# is reported every time but doesn't fail the run. Run by hand, not part of check.sh or CI.
# Docs: docs/fork/e2e-step6.md.
set -u
cd "$(dirname "$0")/.." || exit 2
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

# $SOL_SABOTAGE_DERIVED=build starts from build/'s derived data instead of a cold build, and leaves
# a sabotaged app there: rebuild before testing.
DERIVED=${SOL_SABOTAGE_DERIVED:-build/sabotage}
# Our own output, apart from xcodebuild's (its derived data has a Logs/ folder, the same
# folder as logs/ on a case-insensitive disk). Both are replaced on every run.
LOGS=$DERIVED/sabotage-logs
RUNS=$DERIVED/runs
APP_DIR=$DERIVED/Build/Products/E2E/sol-e2e.app
APP=$APP_DIR/Contents/MacOS/sol-e2e
BUNDLE=$APP_DIR/Contents/Resources/main.jsbundle

use_lock=1
baseline=1
while [ $# -gt 0 ]; do
  case $1 in
    --no-lock) use_lock=0 ;;
    --no-baseline) baseline=0 ;;
    -*) echo "usage: $0 [--no-lock] [--no-baseline] [patch ...]" >&2; exit 2 ;;
    *) break ;;
  esac
  shift
done
# Off this Mac's setup (CI runs one job per machine) there is nobody to share with.
[ -n "${CI:-}" ] && use_lock=0
LOCK=${TMPDIR:-/tmp}
LOCK=${LOCK%/}/sol-e2e-burnin.lock

die() { echo "sabotage: $*" >&2; exit 2; }

# --- Patches to run, all checked before anything changes ---------------------------------

if [ $# -eq 0 ]; then
  set -- e2e/sabotage/*.patch
  [ -e "$1" ] || die "no patches in e2e/sabotage/"
fi
patches=""
for arg in "$@"; do
  case $arg in
    */*) p=$arg ;;
    *.patch) p=e2e/sabotage/$arg ;;
    *) p=e2e/sabotage/$arg.patch ;;
  esac
  [ -f "$p" ] || die "no such patch: $arg"
  case $p in *" "*) die "patch paths must not contain spaces: $p" ;; esac
  patches="$patches $p"
done

if [ -n "$(git status --porcelain)" ]; then
  git status --short >&2
  die "the working tree is not clean: commit or stash first, so the restore is exact"
fi

bad=0
for p in $patches; do
  # Restoring checks out the files a patch names, so a patch may only modify files.
  if git apply --summary "$p" | grep -q .; then
    echo "  $p creates, deletes or renames files: sabotage patches may only modify them" >&2; bad=1
  elif ! git apply --check "$p" 2>/dev/null; then
    echo "  $p does not apply to $(git rev-parse --short HEAD):" >&2
    git apply --check "$p" 2>&1 | sed 's/^/    /' >&2; bad=1
  fi
done
[ $bad -eq 0 ] || die "fix or update the patches above"

# --- Lock, restore on every exit --------------------------------------------------------

locked=0
applied=""   # the patch currently applied, if any
child=""     # the build or test run in progress (its own process group)
spawning=""  # set while run() starts and waits for $child (see cleanup)
before=""    # $! before that start
results=""

# Puts back the files the applied patch names. The tree was clean before, so that restores
# it exactly, however far `git apply` got. Fails (and keeps $applied) if the tree isn't clean
# afterwards.
# A checkout that fails (another git process holding index.lock, say: an editor's poll) is
# tried again a few times; the clean-tree check below has the final word.
restore() {
  [ -n "$applied" ] || return 0
  git apply --numstat "$applied" | cut -f3 | while IFS= read -r file; do
    tries=1
    until git checkout -q HEAD -- "$file" 2>/dev/null; do
      [ $tries -ge 5 ] && { git checkout -q HEAD -- "$file"; break; }
      tries=$((tries + 1))
      sleep 0.5
    done
  done
  [ -z "$(git status --porcelain)" ] || return 1
  applied=""
}

# The shared lock, with step 5's protocol (scripts/e2e-burnin.sh): `mkdir`, our pid inside;
# a lock whose pid is gone is taken over under a second lock; a lock without a pid (a plain
# `mkdir` by hand) never is. $locked is set right after the mkdir, so a signal before the pid
# is written still releases the lock; in that instant another session sees a lock without a
# pid and leaves it alone.
take_lock() {
  mkdir "$LOCK" 2>/dev/null || return 1
  locked=1
  echo $$ >"$LOCK/pid"
}
take_over() {
  mkdir "$LOCK.takeover" 2>/dev/null || return 1
  ok=1
  if [ "$(cat "$LOCK/pid" 2>/dev/null)" = "$1" ] && ! kill -0 "$1" 2>/dev/null; then
    echo "sabotage: removing the lock of a run that is gone (pid $1)"
    rm -f "$LOCK/pid" && rmdir "$LOCK" 2>/dev/null && take_lock && ok=0
  fi
  rmdir "$LOCK.takeover"
  return $ok
}

# Runs on every exit. Signals are ignored from the first command on (every signal trap
# below starts by ignoring them too), so a second Ctrl-C, or CI's INT then TERM, can't stop
# it; the tree goes back first, before anything that could block.
cleanup() {
  trap '' INT TERM HUP
  status=$1
  trap - EXIT
  restore
  # A signal between run()'s `&` and `child=$!` leaves $child empty while the command
  # already runs: then it is $!, if $! changed since run() started. (`$!` is unset before
  # the first `&`, and bash 3.2 reads `${!:-}` as an indirection: hence the set +u.)
  set +u
  if [ -z "$child" ] && [ -n "$spawning" ] && [ "$!" != "$before" ]; then
    child=$!
  fi
  set -u
  if [ -n "$child" ]; then
    kill -TERM -- "-$child" 2>/dev/null # xcodebuild or bun, with everything they started
    wait "$child" 2>/dev/null
    child=""
  fi
  [ -n "$results" ] && rm -f "$results"
  if [ $locked -eq 1 ]; then rm -f "$LOCK/pid"; rmdir "$LOCK" 2>/dev/null; fi
  if [ -n "$(git status --porcelain)" ]; then
    echo "sabotage: the tree is not clean after restoring:" >&2
    git status --short >&2
    status=2
  fi
  exit "$status"
}
trap 'cleanup $?' EXIT
trap 'trap "" INT TERM HUP; echo; echo "sabotage: interrupted, restoring"; exit 130' INT
trap 'trap "" INT TERM HUP; exit 143' TERM
trap 'trap "" INT TERM HUP; exit 129' HUP

if [ $use_lock -eq 1 ]; then
  if ! take_lock; then
    holder=$(cat "$LOCK/pid" 2>/dev/null || true)
    if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null && take_over "$holder"; then
      :
    else
      die "the shared e2e lock is taken ($LOCK${holder:+, pid $holder}): another session is measuring; try later (if nobody holds it and it has no pid, remove it: rmdir \"$LOCK\")"
    fi
  fi
fi
results=$(mktemp "${TMPDIR:-/tmp}/sol-sabotage.XXXXXX") || die "could not create a temporary file"

# Runs a command with its output in log $1, in the background, and waits: a signal stops
# the wait at once (sh runs traps only between commands) and cleanup stops the command.
# The redirection stays on the command, so the trap's own messages reach our output.
# Job control is on from the start of the command to the end of the wait, and nowhere else:
# - the command gets its own process group, so cleanup stops it with everything it started
#   (the apps, the bundle phase's node), while foreground commands (git, find, bun -e) stay
#   in ours, where a Ctrl-C reaches this shell's trap instead of killing only that command;
# - without job control, bash 3.2's `wait` installs its own SIGINT handler, and a SIGINT
#   that arrives just after another signal ended the wait then hangs or crashes the shell
#   before any trap runs (TERM then INT: about half the runs in a test loop). With job
#   control on it doesn't install that handler.
run() {
  log=$1
  shift
  set +u
  before=$!
  set -u
  spawning=1
  set -m
  "$@" >"$log" 2>&1 &
  child=$!
  wait "$child"
  rc=$?
  child=""
  spawning=""
  set +m
  return $rc
}

now() { date +%s; }

rm -rf "${LOGS:?}" "${RUNS:?}"
mkdir -p "$LOGS" "$RUNS"

# Builds the E2E app into build/sabotage. $1: log name.
build() {
  log=$LOGS/$1.build.log
  # shellcheck disable=SC2086 # one word per setting (as scripts/e2e-build.sh)
  run "$log" xcodebuild -workspace macos/sol.xcworkspace -scheme e2e -configuration E2E \
    -derivedDataPath "$DERIVED" ${SOL_E2E_BUILD_SETTINGS:-} build || {
    grep -E "error:" "$log" | grep -v "CoreSimulator\|CoreDevice" | sort -u | head -10 | sed 's/^/    /'
    return 1
  }
}

# Runs the suite against build/sabotage the way the gate does (scripts/e2e-run.sh: random
# order, printed seed, quarantined tests apart and non-blocking), with its run folder (failure
# artifacts and JUnit report) in build/sabotage/runs/$1. $1: log name. Sets $failed (count),
# $suite_rc and $summary, and writes the failing tests' names to $LOGS/$1.failed, read from
# the blocking run's JUnit report (structured: no console colours to strip). A crash of one of
# bun's workers is a failing case there too, but not a test that caught the patch: not counted.
suite() {
  log=$LOGS/$1.test.log
  rundir=$PWD/$RUNS/$1
  junit=$rundir/junit.xml
  rm -rf "$rundir"
  run "$log" env SOL_E2E_APP="$PWD/$APP" ./scripts/e2e-run.sh --artifacts "$rundir"
  suite_rc=$?
  : >"$LOGS/$1.failed"
  # shellcheck disable=SC2016 # JavaScript, not shell
  [ -f "$junit" ] && bun -e '
    const xml = await Bun.file(process.argv[1]).text();
    const unescape = (s) => s.replace(/&quot;/g, "\"").replace(/&apos;/g, "'"'"'")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const attr = (tag, name) => unescape(tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? "");
    const names = new Set();
    for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      if (!/<failure\b/.test(m[2] ?? "")) continue;
      if (attr(m[1], "name") === "(worker crashed)") continue;
      const suite = attr(m[1], "classname");
      names.add(`${suite ? `${suite} > ` : ""}${attr(m[1], "name")}`);
    }
    console.log([...names].sort().join("\n"));
  ' "$junit" | grep . >"$LOGS/$1.failed"
  failed=$(wc -l <"$LOGS/$1.failed" | tr -d ' ')
  summary=$(grep -E '^ *[0-9]+ (pass|fail)$|^Ran [0-9]+ tests' "$log" | tr -s ' ' | tr '\n' ',' | sed 's/,$//; s/^ //; s/, */, /g')
  summary="$summary, seed $(sed -n 's/^seed \([0-9]*\) .*/\1/p' "$log" | head -1)"
}

# --- Baseline: the unpatched build must be green -----------------------------------------

start_all=$(now)
if [ $baseline -eq 1 ]; then
  echo "== baseline (unpatched $(git rev-parse --short HEAD))"
  t0=$(now)
  build baseline || die "the unpatched E2E build failed (log: $LOGS/baseline.build.log)"
  echo "  built in $(($(now) - t0)) s"
  t0=$(now)
  suite baseline
  echo "  suite: $summary ($(($(now) - t0)) s)"
  if [ "$suite_rc" -ne 0 ] || [ "$failed" -ne 0 ]; then
    sed 's/^/    red: /' "$LOGS/baseline.failed"
    die "the unpatched suite is not green, so a red run would prove nothing (log: $LOGS/baseline.test.log)"
  fi
else
  echo "== baseline skipped (--no-baseline): red results below are not proof"
fi

# --- Each patch ------------------------------------------------------------------------

fails=0
for p in $patches; do
  name=$(basename "$p" .patch)
  known=$(sed -n '/^diff --git/q; s/^Known survivor: //p' "$p" | head -1)
  echo "== $name"
  sed -n '/^diff --git/q; /^Known survivor: /d; /^$/d; s/^/  # /p' "$p" | head -3
  [ -n "$known" ] && echo "  (known survivor: $known)"
  t0=$(now)
  applied=$p
  git apply "$p" || { echo "  APPLY FAILED"; echo "$name|APPLY FAILED|-|$(($(now) - t0))" >>"$results"; fails=$((fails + 1)); restore || die "could not restore the tree after $name"; continue; }
  echo "  applied"
  marker=$LOGS/$name.applied
  touch "$marker"
  if ! build "$name"; then
    echo "  BUILD FAILED (log: $LOGS/$name.build.log)"
    echo "$name|BUILD FAILED|-|$(($(now) - t0))" >>"$results"; fails=$((fails + 1)); restore || die "could not restore the tree after $name"; continue
  fi
  # The bundle phase runs on every build; a stale bundle would let a JS patch "survive".
  fresh=$(find "$BUNDLE" -newer "$marker" 2>/dev/null)
  rm -f "$marker"
  if [ -z "$fresh" ]; then
    echo "  BUILD STALE: the app's JS bundle is older than the patch"
    echo "$name|BUILD STALE|-|$(($(now) - t0))" >>"$results"; fails=$((fails + 1)); restore || die "could not restore the tree after $name"; continue
  fi
  echo "  built in $(($(now) - t0)) s"
  restore || die "could not restore the tree after $name" # the suite doesn't read the sources
  suite "$name"
  if [ "$failed" -gt 0 ]; then
    if [ -n "$known" ]; then
      echo "  RED (a known survivor turned red: drop its mark if this holds): $failed failing ($summary)"
      verdict="RED (known)"
    else
      echo "  RED: $failed failing ($summary)"
      verdict=RED
    fi
    sed -n 's/^/    - /; 1,15p' "$LOGS/$name.failed"
    [ "$failed" -gt 15 ] && echo "    ... and $((failed - 15)) more ($LOGS/$name.failed)"
    [ "$failed" -eq 1 ] && echo "    (one red test: check it isn't flaky on the clean build before trusting it)"
    echo "$name|$verdict|$failed|$(($(now) - t0))" >>"$results"
  elif [ "$suite_rc" -ne 0 ]; then
    echo "  ERROR: the suite failed without a failing test (log: $LOGS/$name.test.log)"
    echo "$name|ERROR|0|$(($(now) - t0))" >>"$results"; fails=$((fails + 1))
  elif [ -n "$known" ]; then
    echo "  SURVIVED (known: $known)"
    echo "$name|SURVIVED (known)|0|$(($(now) - t0))" >>"$results"
  else
    echo "  SURVIVED: the suite stayed green ($summary)"
    echo "$name|SURVIVED|0|$(($(now) - t0))" >>"$results"; fails=$((fails + 1))
  fi
  echo "  $(($(now) - t0)) s"
done

# --- Summary --------------------------------------------------------------------------

echo
echo "== summary ($(($(now) - start_all)) s in all)"
while IFS='|' read -r name verdict count secs; do
  printf '  %-34s %-17s %3s failing  %4s s\n' "$name" "$verdict" "$count" "$secs"
done <"$results"
known_list=$(grep '|SURVIVED (known)|' "$results" | cut -d'|' -f1 | tr '\n' ' ')
known_red=$(grep '|RED (known)|' "$results" | cut -d'|' -f1 | tr '\n' ' ')
[ -n "$known_list" ] && echo "== known survivors, still green (no black-box test catches them; see e2e-step6.md): $known_list"
[ -n "$known_red" ] && echo "== marked as known survivors but RED this time (drop the mark if that holds): $known_red"
if [ $fails -eq 0 ]; then
  echo "== every patch turned the suite red${known_list:+, except the known survivors that stayed green}"
else
  echo "== $fails patch(es) did not turn the suite red"
  exit 1
fi
