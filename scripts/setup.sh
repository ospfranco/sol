#!/bin/sh
# One-time setup of a fresh clone. Safe to re-run.
set -e
cd "$(dirname "$0")/.."

git config core.hooksPath .githooks
echo "git hooks: .githooks (secret scan on commit and push)"

# A clone may have the original project as a remote (FORK.md): nothing is ever pushed there.
if git remote get-url upstream >/dev/null 2>&1; then
  git remote set-url --push upstream DISABLED
  echo "remote upstream: fetch only"
fi

missing=""
for tool in gitleaks bun pod xcodebuild; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
  echo "missing tools:$missing (see CLAUDE.md -> Build and run)"
else
  echo "tools ok"
fi
