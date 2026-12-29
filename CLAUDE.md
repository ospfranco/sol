# CLAUDE.md

The Weasel & Fox fork of [ospfranco/sol](https://github.com/ospfranco/sol), a macOS launcher. Read
[`FORK.md`](FORK.md) first (what the fork is, remotes, keeping it safe in public) and
[`docs/fork/analysis.md`](docs/fork/analysis.md) for the architecture, extension recipes and known
rough edges.

## Rules

- **The repo is public.** No secrets, tokens, personal paths or private data in commits; the gitleaks hooks enforce it, and CI again for secrets. Never bypass them (`--no-verify`).
- **Don't name the maintainer.** Files, commit messages, PR titles and PR bodies never name the
  person who maintains this fork or call them he/his. Write "the maintainer" or "the user", or
  leave the person out ("Decided on 2026-12-19").
- **Stay mergeable with upstream.** Keep fork changes small and local; don't reformat files you
  don't otherwise change (upstream mixes prettier and biome styles). Mark fork-only behaviour with a
  short `// Fork:` comment.

## Build and run

One time: `./scripts/setup.sh`, then `bun install` and `cd macos && LANG=en_US.UTF-8 pod install`
(CocoaPods fails under a non-UTF-8 locale). It leaves `Podfile.lock` and `project.pbxproj` as they
are; if another CocoaPods version changes only the `COCOAPODS:` line in `Podfile.lock`, put the line
back and run `cp macos/Podfile.lock macos/Pods/Manifest.lock`.

- **Dev:** `bun start` (Metro) and `bun macos`, or build the `debug` scheme in Xcode
  (`macos/sol.xcworkspace`). The debug app is `sol-debug` (`com.ospfranco.sol.debug`).
- **Check a build from the shell:**
  `xcodebuild -workspace macos/sol.xcworkspace -scheme debug -configuration Debug -derivedDataPath build -allowProvisioningUpdates build`
- **Install for daily use:** `./scripts/install-local.sh` builds Release and replaces
  `/Applications/Sol.app` (old one to the Trash). `--build-only` builds and checks it without
  installing (log: `build/install-local.log`).
- **Tests and checks:** `bun test src`, `./scripts/native-tests.sh`, `bun typecheck`, `bunx biome lint --diagnostic-level=error`.
- **E2E tests:** see *Tests* below. `./scripts/e2e-build.sh` builds the app they drive, `sol-e2e.app`
  (own bundle id, JS bundled, never key, never active, private pasteboard, temp config root). It
  records what would act outside it (URLs, apps, scripts, alerts) and replays the network; what still
  reads the machine is in `e2e/PROTOCOL.md` → *Not yet isolated*.

Settings live in `~/.config/sol/` whatever the bundle id, so any Sol build on this Mac shares
them; don't run two at once.

## Tests

How to write, run and debug them, and the races in the app: [`docs/fork/testing.md`](docs/fork/testing.md).

- **Where:** behaviour the user can see goes in `e2e/characterization/<area>.test.ts` (a new
  `describe` in the area's file); pure functions get a unit test in `src/`, which is also where a
  table of cases belongs.
- **Only through the driver:** e2e tests import `e2e/driver/`, never `src/`, never look at
  `state`, and wait with `expect…`/`waitFor`, never a sleep or a retry. Tag a core flow that runs
  in well under a second `@smoke`.
- **Run:** `./scripts/e2e-build.sh`, then `./scripts/e2e-run.sh [files] [-t pattern]` (the whole suite
  takes about 40 s), and `./scripts/check.sh` before a PR. Never run `e2e/os/` locally: it types on the
  real keyboard.
- **Flaky:** find the cause; `./scripts/e2e-run.sh --repeat 20 <file>` shows whether it is gone.
  Failure artifacts: `build/e2e-artifacts/`.
- **CI** (`.github/workflows/ci.yml`) is a backup of `check.sh`: on pull requests what needs no Mac, and the
  OS smoke when native code changed; on `main` also the e2e suite. `./scripts/sabotage.sh`, which shows
  that the tests can fail, is by hand.

## Parallel sessions

Work comes from the specs in [`docs/fork/specs/`](docs/fork/specs/README.md): one spec per
session, several sessions at once. **Spec 0 (the e2e suite) comes first**. "Done" also
means green e2e tests (*Tests*).

- **Branch** `fork/<spec-file-name>` from `origin/main` (e.g. `fork/01-calculator-separators`).
- **Worktree** in `../sol-worktrees/<branch with / replaced by ->` (e.g.
  `../sol-worktrees/fork-01-calculator-separators`), never in the main checkout `../sol`, which
  stays on `main`.
- **Setup** in the new worktree: `./scripts/worktree-setup.sh` (hooks, bun, pods;
  about a minute). Each worktree has its own `node_modules`, `macos/Pods` and `build/`.
- **Done means** `./scripts/check.sh` passes (all tests, types, lint, rules, and the Release build
  when native code changed), the spec's acceptance criteria are met with tests where they can be, and the
  spec's **Status** says `done (PR #n)` in the same PR.
- **PRs** go to `weaselandfox/sol` `main` (`gh repo set-default` is set to it; never open a PR
  on `ospfranco/sol`). One spec per PR; rebase on `main` before opening it.
- **e2e tests** can run in several sessions at once: don't wait for another
  session (runs just get slower).
- **Running the app** is one session at a time: `./scripts/run-debug.sh` builds with the JS
  bundled in and quits any other running Sol first. Don't start Metro (`bun start`) in parallel
  sessions: every debug build loads JS from whatever Metro runs on port 8081.
- **Stay in your spec's area.** The specs index lists which files each spec touches and where
  they overlap; keep shared files' changes in small, separate functions so merges stay easy.
  Found a problem outside your spec? Note it in the PR, don't fix it there.
