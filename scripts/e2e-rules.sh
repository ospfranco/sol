#!/bin/sh
# Rules that a search of the sources can check: the app stays free of the test mode, and the e2e tests
# stay honest. Needs no build and no Mac.
# Usage: ./scripts/e2e-rules.sh [folder]   (default: this repo; e2e/tools/rules.test.ts gives another)
#
# They catch mistakes, not intent. Known to get past them: execSync("sleep 1"), scheduler.wait and
# Atomics.wait; getConstants()["e2e"]; anything imported under another name (`test as t`).
set -u
cd "${1:-$(dirname "$0")/..}" || exit 2
bad=0

fail() { echo "NOT ALLOWED: $*"; bad=1; }

# forbid MESSAGE PATTERN GREP-ARGUMENTS...: fails on a match, and when grep itself can't do its work.
forbid() {
  message=$1 pattern=$2
  shift 2
  grep -nHE "$pattern" "$@"
  case $? in
    0) fail "$message" ;;
    1) ;;
    *) fail "grep failed, so this was not checked: $message" ;;
  esac
}

# The e2e test bridge is compiled only into the E2E build.
configs=$(awk '/isa = XCBuildConfiguration/ { flag = 0 } /SOL_E2E/ { flag = 1 }
  /name = / && flag { gsub(/[;\t ]/, ""); print; flag = 0 }' macos/sol.xcodeproj/project.pbxproj | sort -u)
[ "$configs" = "name=E2E" ] || fail "SOL_E2E must be set in the E2E configuration and no other, not: $configs"

# Outside the test-mode folders only these files know the E2E build: the app never branches on it.
hooks='index.js|src/config.ts|macos/sol-macOS/(AppDelegate|views/Panel|managers/(HotKey|Panel)Manager|lib/(ApplicationSearcher|BookmarkHelper|ClipboardHelper|JSIBindings|KeyboardShortcutRecorder|ShellHelper|SolNative))\.(swift|mm)'
found=$(grep -rnHIE "SOL_E2E|SolE2E|\bE2E(\.[a-z]|Bridge|Seams|Process)|\be2e[A-Z]|\.e2e\b|[\"'\`](\.\.?/|src/)*testing/" \
  index.js src macos/sol-macOS)
[ $? -le 1 ] || fail "grep failed, so the test mode in the app was not checked"
found=$(echo "$found" | grep -vE "^(src/testing/|macos/sol-macOS/Testing/|($hooks):|$)")
[ -z "$found" ] || { echo "$found"; fail "test mode outside the files listed in scripts/e2e-rules.sh"; }

# e2e tests drive Sol only through the driver, never src/, so a native rewrite can run them too.
forbid "e2e/ imports src/: tests and the driver see Sol only through the protocol" \
  "(from|import|require\() *\(?[\"'\`](\.\.?/)*src/|[\"'\`]\.\./+src[\"'\`/]" -r --include='*.ts' --exclude=rules.test.ts e2e

tests=$(find e2e -name '*.ts' -not -path 'e2e/driver/*' -not -path 'e2e/tools/*')
[ -n "$tests" ] || { fail "no e2e tests found"; tests=/dev/null; }
# shellcheck disable=SC2086 # one word per file
{
  forbid "sleeps in e2e tests: wait with the driver's expectations or waitFor instead" \
    'setTimeout|setInterval|Bun\.sleep|(^|[^A-Za-z0-9_.])sleep(Sync)?\(' $tests
  forbid "e2e tests use the debug state dump: assert on the tree, clipboard or effects" \
    "debugState|[\"'\`]state[\"'\`]" $tests
  # .skip, .only and the like leave tests out without a word; .each, .concurrent and .serial leave no
  # failure artifacts (docs/fork/testing.md, "Bun"). So: only plain test, it and describe. For `it` only
  # bun's own modifiers count, because it is also a usual parameter: rows.find((it) => it.text).
  modifiers='(only|skip|todo|failing|concurrent|serial|if|each)(If)?'
  forbid "only plain test(), it() and describe(), and no retries, in e2e tests" \
    "(^|[^.A-Za-z0-9_\$\"'/-])((test|describe)(\.[A-Za-z]|\[)|it(\.|\[[\"'\`])$modifiers\b|x(test|it|describe)\b)|\bretry:" $tests
}

[ $bad -eq 0 ] && echo "ok"
exit $bad
