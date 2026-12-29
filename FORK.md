# About this version

This is **the [Weasel & Fox](https://github.com/weaselandfox) version** of
[**ospfranco/sol**](https://github.com/ospfranco/sol), the macOS launcher by Oscar Franco. It began as
a fork and is developed on its own: it doesn't follow the original's changes and isn't kept mergeable
with it. If you want Sol itself, use the original.

- **Origin:** forked from `ospfranco/sol` at `6b8ebd5` (v2.1.365) on 2026-12-19, with full history. The
  repository is still a public GitHub fork of it.
- **License:** Sol is MIT-licensed and so is this version. [`LICENSE`](LICENSE) keeps the original
  copyright notice, which must stay in every copy.
- **The original as a remote** is optional, for looking something up:
  `git remote add upstream https://github.com/ospfranco/sol.git`, then `./scripts/setup.sh`, which blocks
  pushing to it. Pull requests go to `weaselandfox/sol`, never to the original.

## What is different, and why

How it works now is in [`docs/fork/analysis.md`](docs/fork/analysis.md); the larger changes have a
[spec](docs/fork/specs/README.md) with their decisions.

- **Fewer features** ([spec 6](docs/fork/specs/06-lean.md)): what the maintainer doesn't use is gone, with
  its native code, so there is less to keep working, secure and test.
- **No updater:** its feed was the original's, so an update would have replaced this version. A new
  version is a new build.
- **No crash reporting:** native errors go to the system log.
- **Nothing goes online but a translation.** Bookmark icons come from the browsers' files, never from the
  network, which would tell others what is bookmarked. Requests need HTTPS.
- **Settings are safe:** a file that can't be read is never overwritten without a copy, edits by hand are
  kept, and only the user can read the files.
- **Nothing destructive runs unasked,** and a question can't be answered by a key held down or while Sol
  is hidden.
- **Hardened:** the Release build has no `get-task-allow`, so other programs can't debug it and use the
  access macOS gives Sol; `scripts/install-local.sh` refuses a build that has it. The calculator reads
  expressions itself (arithmetic and functions only) instead of with `expr-eval`, which is no longer
  maintained. A copied Wi-Fi password is marked as concealed, so clipboard managers leave it out.
- **Search** ranks by use and finds initials and letters in order, says what Enter does without results,
  and finds emoji by Slack's names, from iamcal's emoji-data (MIT; its notice is in
  `src/lib/slackShortcodes.ts`).
- **Access in one place:** Settings → Access shows Accessibility, Full Disk Access and Location, and
  asks for them or opens the right settings. Asking for Accessibility
  first removes Sol's own entry when macOS doesn't accept it: after a change of signature, such as from
  the original's build to this one, the old entry looks switched on but doesn't apply. Then it asks
  and opens System Settings as well, because macOS can leave out its own prompt.
- **Quicker and steadier:** folders and bookmarks are read again only when they changed, an app that
  hangs doesn't hold up Sol, and an AppleScript that hangs holds up only other AppleScripts.
- **Tests** drive the real app through a bridge that is only in the E2E build
  ([`docs/fork/testing.md`](docs/fork/testing.md)).
- **Signing** uses the maintainer's own Apple team (`DEVELOPMENT_TEAM`).

## Keeping it safe in public

The rule: **nothing goes in this repo that couldn't be on the public internet.**

What enforces it:

- **Pre-commit hook** (`.githooks/pre-commit`): gitleaks scans what you stage; a secret blocks the
  commit. The hook refuses to commit when gitleaks isn't installed (`brew install gitleaks`).
  It also refuses a path in someone's home folder (`.gitleaks-hooks.toml`); write `~`, `$HOME` or
  `/Users/USER/`.
- **Pre-push hook** (`.githooks/pre-push`): scans every commit you're about to push, also ones made
  with `--no-verify`, with the same rules. If it refuses something that must stay, such as a path in an
  old commit of the original project, add the fingerprint of that finding to `.gitleaksignore`, with
  the reason. This prints it:

  ```sh
  gitleaks git -v --redact --config .gitleaks-hooks.toml --log-opts="origin/main..HEAD" .
  ```

- **CI** (`.github/workflows/secret-scan.yml`): scans the full history for secrets on every push and
  PR. Not for home folder paths: old commits of the original project hold some.
- **`.gitignore`**: `.env*`, `src/env.ts` and `sentry.properties` (from when Sol had Sentry),
  signing material (`*.p8`, `*.p12`, certificates, provisioning profiles).
- `.gitleaks.toml` allowlists only `Podfile.lock` (CocoaPods checksums trip the generic rule).
  The original's history was scanned at fork time: that was the only finding.

Where things that must stay secret go instead:

- Local config: shell environment or the macOS Keychain.
- CI: GitHub Actions secrets (never echoed), in workflows that don't run for PRs from forks.
- Signing: your own Keychain, never the repo.

Commits in this clone use the GitHub noreply address, so they expose no email.

### Dependencies

- **GitHub Actions** are pinned to commits, and the gitleaks image in `secret-scan.yml` to a digest.
  Dependabot (`.github/dependabot.yml`) opens one pull request a month that updates the actions, with
  releases at least 7 days old; security updates come separately, without the wait. The gitleaks
  image is updated by hand.
- **npm packages** get no version updates from Dependabot. When bun resolves a
  new version it leaves out releases younger than 7 days (`minimumReleaseAge` in `bunfig.toml`);
  what `bun.lock` already holds installs as before.

### Public-repo settings (2026-12-19)

Secret scanning with push protection, Dependabot alerts and security updates are on. Since
2026-12-27 CodeQL's default setup scans JavaScript/TypeScript and the workflows (not Swift, which
needs a full build). On a fork, Dependabot's version updates must also be enabled in the settings. Actions run
with a read-only token, can't approve PRs, and need approval for every outside contributor's PR.
Never attach a self-hosted runner on a personal machine: PRs from forks could run code on it.
