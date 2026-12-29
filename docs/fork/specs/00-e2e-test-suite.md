# 0. End-to-end test suite (before everything else)

**Status:** done (on `main`, 2026-12-21). How the suite works and is used: [`../testing.md`](../testing.md);
the protocol: [`../../../e2e/PROTOCOL.md`](../../../e2e/PROTOCOL.md).

**Made smaller on 2026-12-28.** This spec also asked for test selection by a coverage map, a burn-in and a
quarantine of flaky tests, a red→green proof, mutation testing, and a lock on the suite's own files. They were
built and then removed: the whole suite runs in about 40 s, so for one developer they cost more than they
saved. What follows leaves them out. It still names features that went with [spec 6](06-lean.md).

## Goal

A fast, stable and effective end-to-end suite for Sol that agents use to verify their own work,
so they can work autonomously. It tests behaviour the way a user sees it, never flakes, and proves it
catches regressions.

The tests must **outlive the implementation**: Sol may be rebuilt natively in Swift later.
The same suite must then verify the native app unchanged. Tests and docs are the durable part
of this product; the implementation is replaceable.

## Decisions (2026-12-19)

1. **Hybrid**, built so that **the tests don't depend on React Native**:
   - **Contract e2e (the gate):** black-box tests drive the real app through a small, documented
     **test protocol**, served by a test bridge compiled only into an E2E build. A native Swift
     rewrite implements the same protocol and the same tests run against it.
   - **OS smoke:** five tests or fewer that use real macOS input (global hotkey, real typing,
     focus loss hides the panel, Enter pastes into TextEdit), on a GitHub macOS runner.
   - **Unit tests** stay for pure helpers (implementation-level, may be rewritten with the code).
   - An in-process driver that runs the same contract tests against the JS stores in bun is
     allowed later as a fast local mode, **not** as part of the gate.
2. **Where:** locally on every change (`scripts/check.sh`), and GitHub Actions on `main` (first on
   every PR; what runs when now: `docs/fork/testing.md`). The repo is public, so standard macOS
   runners are free.
3. **Zero retries.**

## What to build

### A. E2E build and isolation (in the app)

- Build configuration `E2E` (copy of Debug, JS bundled, `SOL_E2E` compile flag), bundle id
  `com.weaselandfox.sol.e2e`, product `sol-e2e`, shared scheme `e2e`. A check fails the build if
  the bridge's symbols end up in Release.
- Launched directly as a binary with a per-worker **config root**, bridge port and token; several
  instances run side by side without touching the maintainer's Sol, its config or their session.
- Isolation seams, at the lowest OS call only: config root for all persistence (also fixes the hard-coded
  `/Users/<name>` paths), in-memory Keychain, no global hotkeys or hyper key, panel shown without
  becoming key, private pasteboard, paste/insert/open/AppleScript/toasts **recorded** instead of
  performed, fixture app list, controllable clock, recorded network replay (unknown request =
  test error), pinned locale, timezone, appearance and OS version, and Sentry, media keys, status
  bar, launch-at-login and the appearance restart off.
- Test-mode code lives in new files (`macos/sol-macOS/Testing/`, `src/testing/`); upstream files
  only get small `// Fork:` hooks. Feature code never branches on test mode.

### B. The test protocol (the contract)

- Documented in `e2e/PROTOCOL.md`; versioned. Commands, roughly: `reset(fixture)`, `show`,
  `hide`, `key(code, mods)`, `type(text)`, `settled`, `tree`, `clipboard`, `effects(since)`,
  `screenshot`.
- **What tests may observe is the contract:** the visible tree (stable element identifiers plus
  text), the clipboard, and recorded effects (`hide`, `toast`, `paste`, `insert`, `openURL`,
  ...). Identifiers are listed in `PROTOCOL.md` and added to the UI as `testID`s.
- A `state` dump of internal stores may exist for **debugging failures only**: tests must not
  assert on it (a check enforces this), because a rewrite won't have the same stores.
- Fixtures (config, state, apps, clock, network recordings) are plain files in a documented
  format, so a native app can load the same ones.

### C. Test API and suite

- `bun test` runner. Tests import only the driver (`e2e/driver/`), **never `src/`**:
  `sol.show()`, `sol.type("1,5 + 1")`, `sol.expectRow(0, {text: "2,5"})`, `sol.press("enter")`,
  `sol.clipboard()`, `sol.expectEffects([...])`. Waits poll until a condition holds or time out:
  no sleeps.
- Coverage of today's important behaviour (characterization tests, before any feature work):
  app search and launch, keyboard navigation (arrows, Enter, Esc, ⌘1–9), calculator, unit and
  timezone conversion, copying a result, web-search fallback, quick links (create, edit, delete),
  scripts, clipboard history, emoji picker, scratchpad, settings persisted under the config root,
  file search over a fixture folder, translate (replayed network), window-manager commands
  (recorded effects). Tag about ten of them `@smoke`.
- OS smoke (`e2e/os/`): at most five tests through macOS UI automation, run in CI only (they
  take over the keyboard).

### D. Anti-flake rules

- No sleeps in tests (a check rejects them); wait on `settled`, then poll.
- Hermetic per worker; reset between tests instead of relaunching (relaunch only for
  persistence tests, tagged).
- Zero retries in the gate; a pass-after-retry counts as flaky.
- Every run is in random order (seed printed).
- Every failure leaves artifacts: tree, effects, clipboard, app logs, the last bridge commands and
  a panel screenshot, so an agent can debug without asking.

### E. Effectiveness (prove the tests catch things)

- **Sabotage set:** `e2e/sabotage/*.patch`, one per critical behaviour (e.g. Enter copies
  `value (query)` again, Enter no longer swallowed, `onHide` not emitted, config root ignored).
  Run by hand, each patch must turn at least one test red. Every spec PR adds a patch for its own
  behaviour.
- **Checks in `check.sh`:** no sleeps, skips or `src/` imports in e2e tests, no test-mode branches
  outside the listed files, no bridge in other builds.

### F. Wiring

- `scripts/check.sh` runs the whole suite.
- GitHub Actions: build the E2E app (cached), run every test and the OS smoke (when: `testing.md`). Never
  a self-hosted runner on the maintainer's Mac (public repo: PRs from forks could run code on it).

## Acceptance criteria

- The full contract suite runs **under 2 minutes** locally with parallel workers on the maintainer's
  Mac, median **under 0.5 s per test** after app start, while they keep working (no focus taken,
  no keystrokes in their apps, their `~/.config/sol` and clipboard untouched; a guard fails a run that
  points at them).
- **Zero flakes:** the full suite passes 20 consecutive full runs in random order.
- Every sabotage patch turns the suite red.
- Characterization tests cover every area listed in C, with `@smoke` under 15 s.
- No test imports `src/` or asserts on the `state` dump; `PROTOCOL.md` describes everything a
  native implementation needs to run the suite.
- CI runs on PRs and `main` and is green; the bridge isn't present in a Release build.

## Out of scope

The native Swift rewrite itself (a separate decision; this suite is what would make it safe).
