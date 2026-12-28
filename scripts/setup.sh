#!/bin/sh
# One-time setup of a fresh clone of this fork. Safe to re-run.
set -e
cd "$(dirname "$0")/.."

git config core.hooksPath .githooks
echo "git hooks: .githooks (secret scan on commit and push)"

if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream https://github.com/ospfranco/sol.git
fi
git remote set-url --push upstream DISABLED
echo "remote upstream: ospfranco/sol (fetch only)"

missing=""
for tool in gitleaks bun pod xcodebuild; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
  echo "missing tools:$missing (see FORK.md -> Developing)"
else
  echo "tools ok"
fi
