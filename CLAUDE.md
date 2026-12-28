# CLAUDE.md

The Weasel & Fox fork of [ospfranco/sol](https://github.com/ospfranco/sol), a macOS launcher. Read
[`FORK.md`](FORK.md) first (what the fork is, remotes, keeping it safe in public) and
[`docs/fork/analysis.md`](docs/fork/analysis.md) for the architecture, extension recipes and known
rough edges.

## Rules

- **The repo is public.** No secrets, tokens, personal paths or private data in commits; the gitleaks hooks and CI enforce it. Never bypass them (`--no-verify`).
- **Don't name the maintainer.** Files, commit messages, PR titles and PR bodies never name the
  person who maintains this fork or call them he/his. Write "the maintainer" or "the user", or
  leave the person out ("Decided on 2026-12-19").
- **Stay mergeable with upstream.** Keep fork changes small and local; don't reformat files you
  don't otherwise change (upstream mixes prettier and biome styles). Mark fork-only behaviour with a
  short `// Fork:` comment.
- Don't run `bun release`, `bun bump` (commits, tags and pushes) or `bun pods` (deletes
  `Podfile.lock`); `bun dev` is broken upstream (no such fastlane lane).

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
- **Tests and checks:** `bun test src/lib`, `bun typecheck` (4 errors upstream at fork time),
  `bunx biome lint src`.
- **E2E tests** (spec 0): see *Tests* below. Building the app they drive:
  `./scripts/e2e-build.sh` makes `sol-e2e.app` (own bundle id, JS bundled, never key, never
  active, private pasteboard, temp config root). It records what would act outside it (URLs,
  apps, scripts, alerts) and replays the network; what still reads the
  machine is in `e2e/PROTOCOL.md` → *Not yet isolated*.

Settings live in `~/.config/sol/` whatever the bundle id, so any Sol build on this Mac shares
them; don't run two at once.

## Tests

- **Where:** behaviour the user can see goes in `e2e/characterization/<area>.test.ts` (a new
  `describe` in the area's file); a spec's acceptance tests are in `e2e/acceptance/`; pure
  functions get a unit test in `src/`. How to write one: `docs/fork/e2e-step3.md`.
- **Only through the driver:** e2e tests import `e2e/driver/`, never `src/`, never look at
  `state`, and wait with `expect…`/`waitFor`, never a sleep or a retry. Tag a core flow that runs
  in well under a second `@smoke`.
- **Run:** `bun test e2e/characterization/<file>` while working (`-t @smoke` for the smoke set),
  then `./scripts/check.sh`, which runs what the change affects and burns in new or changed tests:
  20 passes prove a test stable, once, until it changes or fails (`docs/fork/e2e-step4.md`;
  `./scripts/test-affected.sh --plan` says why). Never run `e2e/os/` locally: it types on the
  real keyboard.
- **Prove:** `./scripts/check.sh --prove` (commit first) shows that the new tests fail without the
  change and pass with it (`docs/fork/e2e-step7.md`).
- **Flaky:** find the cause; the next check then asks for 20 passes again.
  `./scripts/e2e-burnin.sh 20` runs the suite 20 times; quarantine is a last resort with an issue
  (`docs/fork/e2e-step5.md`). Failure artifacts: `build/e2e-artifacts/`.
- **Locked:** acceptance tests, the driver and the suite's tooling change only in a commit marked
  `[acceptance-change]`, except dropping a spec's line from `bunfig.toml` in its own PR.
- **CI** (`.github/workflows/e2e.yml`): affected tests and the OS smoke on pull requests (not
  on a branch without one), everything on `main`. No nightly: `./scripts/sabotage.sh`
  and the 20 full runs are by hand.

## Parallel sessions

Work comes from the specs in [`docs/fork/specs/`](docs/fork/specs/README.md): one spec per
session, several sessions at once. **Spec 0 (the e2e suite) comes first**. "Done" also
means green affected e2e tests and, for features, the red→green proof (*Tests*).

- **Branch** `fork/<spec-file-name>` from `origin/main` (e.g. `fork/01-calculator-separators`).
- **Worktree** in `../sol-worktrees/<branch with / replaced by ->` (e.g.
  `../sol-worktrees/fork-01-calculator-separators`), never in the main checkout `../sol`, which
  stays on `main`.
- **Setup** in the new worktree: `./scripts/worktree-setup.sh` (hooks, `src/env.ts`, bun, pods;
  about a minute). Each worktree has its own `node_modules`, `macos/Pods` and `build/`.
- **Done means** `./scripts/check.sh` passes (tests, no new type errors, biome on changed files,
  debug build), the spec's acceptance criteria are met with tests where they can be, and the
  spec's **Status** says `done (PR #n)` in the same PR.
- **PRs** go to `weaselandfox/sol` `main` (`gh repo set-default` is set to it; never open a PR
  on `ospfranco/sol`). One spec per PR; rebase on `main` before opening it.
- **e2e tests** can run in several sessions at once: `./scripts/check.sh`, with or without
  `--prove`, needs no lock, so don't wait for another session (runs just get slower). Only the
  full burn-in (`e2e-burnin.sh`) and `sabotage.sh` take the shared lock, by themselves.
- **Running the app** is one session at a time: `./scripts/run-debug.sh` builds with the JS
  bundled in and quits any other running Sol first. Don't start Metro (`bun start`) in parallel
  sessions: every debug build loads JS from whatever Metro runs on port 8081.
- **Stay in your spec's area.** The specs index lists which files each spec touches and where
  they overlap; keep shared files' changes in small, separate functions so merges stay easy.
  Found a problem outside your spec? Note it in the PR, don't fix it there.
