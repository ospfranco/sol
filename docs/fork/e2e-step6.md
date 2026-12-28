# Spec 0, step 6: sabotage set and mutation report

Done on 2026-12-20, without the red→green proof. Step 6 of
[spec 0](specs/00-e2e-test-suite.md) (§ F); step 3 is in [`e2e-step3.md`](e2e-step3.md). The
red→green proof (`check.sh --prove`) follows in Phase 2, by another
session.

## Result

- **Sabotage set** (`e2e/sabotage/*.patch`, 11 patches then, 15 on 2026-12-28): each breaks one
  critical behaviour in a few lines. **9 of those 11 turned the suite red; 2 were known survivors**
  (below), races that
  no black-box test can catch deterministically: `loadingbar-js-driver` (a rare crash) and
  `reset-skips-index-wait` (a search can't get ahead of the indexing). The runner marks them
  as such and reports them on every run. (Spec 6 has since removed `reset-skips-index-wait` and
  `clipboard-history-not-recorded` with their features, and `loadingbar-js-driver` went on
  2026-12-28: no known survivor is left.)
- **Runner** (`scripts/sabotage.sh`): builds the unpatched app and requires a green suite,
  then for each patch applies it, builds, runs the suite the way the gate does
  (`scripts/e2e-run.sh`: random order, quarantined tests apart and non-gating, acceptance
  tests excluded) and requires at least one failing test, then restores the tree. On the
  final base (8c255cf, 105 tests) the full set took **31 min 29 s** and exited 0, at load
  averages of 11–16 from other sessions: every suite ran about twice as slow as on a quiet
  Mac (the unpatched suite 107 s, against 64 s in `check.sh` just before). Earlier runs:
  16 min 38 s on step 5 (101 tests), 16 min 9 s and 18 min 20 s before it. Per patch 2–5 min
  there, 1–4 min on a quieter Mac. Step 5's failure artifacts, gathered for every failing
  test, add the most: `config-root-ignored`'s suite took 236 s and `enter-not-swallowed`'s
  175 s (104 and 65 failures), against 75–118 s for the others; they left 27 MB in
  `build/sabotage/runs/`.
- **Mutation report** (`scripts/mutation.sh`): StrykerJS 10.2.0 through `bunx`, on the `src/`
  lines changed since the merge base, killed by the unit tests (`bun test src`). Advisory at
  70%, always exits 0 unless Stryker can't run. On the fork's own `src/` changes it scores
  **9.3%** (4 of 43 mutants killed, 8 s): the unit tests can't kill store or UI mutants. The
  contract suite could, at a cost estimated below.

## Running it

```sh
./scripts/sabotage.sh                         # every patch (takes the shared e2e lock)
./scripts/sabotage.sh escape-does-not-hide    # one or more, by name or path
./scripts/sabotage.sh --no-lock ...           # the caller already holds the lock
./scripts/sabotage.sh --no-baseline name      # while writing a patch only: no proof
./scripts/mutation.sh                         # changed lines since origin/main
./scripts/mutation.sh 6b8ebd5 src/lib         # another base, limited to paths
```

The runner:

- refuses a dirty tree (untracked files included) and checks that every patch applies, and
  only modifies files, before it changes anything;
- builds into `build/sabotage/` (its own derived data, reused across patches and runs: only
  the first build is cold, about 4 min; then 23–37 s per patch) and runs the suite with
  `SOL_E2E_APP` pointing there. `build/Build/Products/E2E/sol-e2e.app` is never touched (its
  timestamps were unchanged after the runs below);
- restores the tree right after each build (the suite doesn't read the sources) and again on
  every exit: success, failure, `INT`, `TERM`, `HUP`. Restoring checks out exactly the files
  the patch names, so it works however far `git apply` got (a checkout that fails, say on
  another git process's `index.lock`, is retried up to five times), and then requires a clean
  tree (otherwise the run stops with exit 2 instead of building the next patch on top). Every
  signal trap and the exit trap start by ignoring `INT`, `TERM` and `HUP`, so a second
  signal (a second Ctrl-C, or `INT` then `TERM` from a CI cancel) is ignored from then on;
  the exit trap restores first and only then stops the build or test run in progress (also
  one started just before the signal, before `run()` noted its pid: then it takes `$!`),
  then removes its temp file and the lock. What stays open: a signal that arrives in the few
  instructions between the first signal and the trap's first command (bash runs a trap only
  at a command boundary), and `kill -9`, which no trap sees;
- runs each build and test run in the background in its own process group and waits: `sh`
  runs a trap only between commands, and stopping the group also stops what the command
  started (the apps `bun` launched). Job control (`set -m`) is on only from that command's
  start to the end of the wait: every other command (`git`, `find`,
  `bun -e`) stays in the runner's process group, so a Ctrl-C there reaches the runner's trap
  instead of killing only that command. Job control during the wait also avoids a bash 3.2
  bug: without it, `wait` installs bash's own `SIGINT` handler, and an `INT` arriving just
  after another signal ended the wait hung or crashed the shell before any trap ran (`TERM`
  then `INT`: about half of the runs in a loop, also with the round-2 traps);
- checks that the app's JS bundle is newer than the patch (the bundle phase runs on every
  build), so a stale bundle can't make a JS patch "survive";
- reads the red tests from the JUnit report of `e2e-run.sh`'s gating run, not its console
  lines; quarantined tests (`e2e/quarantine.json`) run apart and can't make a patch red or
  the baseline fail;
- prints per patch the patch's comment, `applied`, the build time, one verdict and the time,
  then a summary. The verdicts:

  | Verdict | Meaning | Fails the run |
  |---|---|---|
  | `RED` | at least one failing test (listed, at most 15; all in `<patch>.failed`); with exactly one, a hint to check that test isn't flaky | no |
  | `SURVIVED` | the suite stayed green | yes |
  | `SURVIVED (known)` | a known survivor stayed green (below); printed with its reason, and listed again at the end of every run | no |
  | `RED (known)` | a known survivor turned red: if that holds, drop its mark | no |
  | `APPLY FAILED` | `git apply` failed after the check (the tree changed meanwhile) | yes |
  | `BUILD FAILED` | the build failed (never counted as red) | yes |
  | `BUILD STALE` | the app's JS bundle is older than the patch | yes |
  | `ERROR` | the suite failed with no failing test (a crash outside a test) | yes |

  It exits 1 if any patch fails the run, 2 for a setup error (dirty tree, a patch that
  doesn't apply, lock taken, baseline not green);
- logs everything in `build/sabotage/sabotage-logs/` (`<patch>.build.log`, `.test.log`,
  `.failed`; apart from `xcodebuild`'s own `Logs/`, the same folder as `logs/` on a
  case-insensitive disk) and keeps each suite's run folder (JUnit report and the failure
  artifacts of step 5) in `build/sabotage/runs/<patch>/`. Both are replaced on every run;
  the derived data in `build/sabotage/` (about 2.8 GB) is reused. Coverage records aren't
  written (the runner doesn't set `SOL_E2E_COVERAGE_DIR`).

**Known survivors.** A line `Known survivor: <reason>` in a patch's comment marks a patch no
black-box test can catch. It stays in the set and is built and run every time, so a change
that makes it catchable shows up as `RED (known)`; it doesn't fail the run. Decided on
2026-12-20 for the two races below, of which spec 6 removed one; a new mark needs the same kind of argument in this doc.

Tested (each time `git status` clean afterwards, no temp file, the lock gone):

- mid-build with `INT`, and with `TERM` (exit 130, 143; no `xcodebuild` left);
- mid-build with `TERM`, then within 50 ms a second `TERM`, an `INT` and a `HUP` while the
  cleanup ran (exit 143; tree restored; nothing left in the build's process group). Before
  the fix a second signal there killed the shell with the patch still applied;
- mid-build with two `INT`s while `swift-frontend` compiled (exit 130; no process with the
  worktree's path left);
- mid-suite with `INT` (exit 130; no `sol-e2e` from `build/sabotage` left running);
- round 3, two signals 0–50 ms apart while a stand-in child waited in `run()`, in a scratch
  repo with the runner's own functions and traps: 0 of 600 runs went wrong. But every
  signal there came after `child=$!`; a signal between the `&` and `child=$!` (the code
  review found it) left the child running after the runner had exited and released the
  lock. The same loop with the round-2 traps (or with job control off during the wait) hung
  or crashed in about half of the `TERM INT` and `HUP INT` runs;
- round 4, the same scratch setup driven from Perl (microsecond timing): one `TERM` 0–1.5 ms
  after the line before `run()`, so it often lands inside the spawn: the round-3 code left
  the child running in **46 of 150** runs, the fixed code in **0 of 150**. Two signals
  (`TERM TERM`, `TERM INT`, `INT INT`, `INT TERM`, `HUP INT`, `TERM HUP`; the second 0–50 ms
  after the first), first at the spawn and first 0–200 ms later, 100 runs each, then 1,100
  more at the spawn: **1 of 2,300** went wrong. That one (`TERM HUP` at the spawn) hung and
  was killed after 2 s, so the patch and the lock stayed; it didn't come back in 300 more
  `TERM HUP` runs at the spawn, which recorded the state of a hung runner (none hung), so its
  cause is unknown. A runner killed like that is what the next run's dirty-tree check and
  the stale-lock takeover handle; while a hung runner is still alive it holds the shared
  lock and other sessions are refused until someone kills it (the takeover only frees a
  lock whose pid is gone);
- round 3, in a pty (`script`, Ctrl-C typed as `^C`): during a foreground command the
  command and then the runner's trap ran (exit 130, tree restored, lock gone); during
  `run()` the child had its own process group, the Ctrl-C reached the trap, and the group
  was stopped (nothing left); two Ctrl-Cs 0–40 ms apart during `run()`: 20 of 20 clean;
- the lock: a plain `mkdir` lock and a live pid are refused (exit 2), a dead pid's lock is
  taken over and released at the end.

Started with `&` from a script or a CI step (a non-interactive shell), the runner ignores
`INT` from the start, and `sh` can't trap a signal ignored on entry: stop such a run with
`TERM`, or start it in the foreground. Started with `&` from an interactive shell, it gets
its own process group and `INT` works.

**The shared lock.** The runner takes `$TMPDIR/sol-e2e-burnin.lock` itself with step 5's
protocol (`scripts/e2e-burnin.sh`): `mkdir` with its pid inside; a lock whose pid is gone is
taken over under `$TMPDIR/sol-e2e-burnin.lock.takeover`; a lock without a pid (a plain
`mkdir` by hand) never is. It fails at once (exit 2) if another session holds it; it never
waits. It skips the lock when `CI` is set (a CI job has its machine to itself) or with
`--no-lock`. Timings here were measured while other sessions built and burned in on the same
Mac (load averages up to 200+ in the first rounds, 3–16 later), so they are noisy: the
unpatched suite took 32–107 s against step 3's 31 s.

## The patches

Each patch starts with a comment saying what it breaks (text before the first `diff --git`,
which `git apply` ignores), was made with `git diff -U1` from the worktree, and applies to
`origin/main` (8c255cf, steps 4 and 5 included; first made on 3683c20). Red counts from the
full run on that base (105 tests, random order). Earlier runs had the same counts except:
`config-root-ignored` 93 (95 tests) and 100 (101 tests), `enter-not-swallowed` 58 and 66:

| Patch | Breaks | Red | Red tests |
|---|---|---|---|
| `copied-result-with-query` | Enter on a calculator or `ip` result copies the query or label with it again: `4 (2+2)`, `192.0.2.1 (IP)` (`formatTemporaryResultForClipboard`; replaced `copied-result-garbled` with spec 2, 2026-12-21, 142 tests) | 6 | copying a result: Enter copies only the value…, `ip`…; reset: leaves a query, a copied result…; settled: a key pressed after typed text…; spec 2: `2+2`, `ip` |
| `enter-not-swallowed` | The key monitor stops swallowing Enter (`handledKeys` in `HotKeyManager.swift`) | 65 | Enter reaches the field, which loses the focus; the next test's `reset` then can't focus the search field (62 of the 65 fail there; the count depends on the order) |
| `onhide-not-emitted` | `hideWindow` no longer emits `onHide` (native, `PanelManager.swift`) | 3 | keyboard navigation: Escape hides Sol and clears the query; clipboard history: typing filters…; emoji: a used emoji comes first… |
| `config-root-ignored` | `config.json` and `state.json` go to the default location, `~/.config/sol` of the home directory (`src/stores/config.ts`) | 104 | The fixture's config isn't read, so Sol starts with onboarding and `reset` can't focus the search field; only 1 test passes |
| `reset-skips-index-wait` (removed with its feature, spec 6) | `reset` no longer waits for the file index (`src/testing/bridge.ts`: no `await` on `indexPaths`, no `hasIndexedContent`) | 0 | known survivor (below) |
| `loadingbar-js-driver` (removed 2026-12-28: no test can catch it, so it proved nothing) | `LoadingBar` back on the JS driver (`useNativeDriver: false`) | 0 | known survivor (below) |
| `escape-does-not-hide` | Escape no longer hides from search and emoji (`keystroke.store.ts`; run again for spec 6, 2026-12-23) | 10 | Escape hides Sol and clears the query; spike: Escape goes through the native key handler; reopening Sol: the six that press Escape; the app's own hide (Escape) keeps its order… (two) |
| `down-does-not-move` | Down (and Ctrl+N/J) no longer moves the search selection | 4 | Down and Up move…; Ctrl+N and Ctrl+P…; prefix matches…; Today: with a disabled item… |
| `clipboard-history-not-recorded` (removed with its feature, spec 6) | Copied text no longer enters the clipboard history (`clipboard.store.tsx`) | 4 | the four clipboard-history tests that copy |
| `quick-link-not-saved` | Create in the quick-link form saves nothing (`createCustomItem`) | 2 | create: the form adds a quick link…; settings… survive a relaunch |
| `no-web-search-fallback` | Enter with no results no longer searches the web (only ⌘Enter does) | 8 | the four web-search fallback tests that press Enter; Up recalls the last query; settings: the search engine…; reset after a hidden panel… |
| `three-digits-read-as-decimals` | One separator before three digits is a decimal one again, so `1.000` is 1 (`findDecimalSeparator`; added with spec 1, 2026-12-21, 138 tests) | 5 | calculator: thousands separators are read…, a separator after more than three digits…; spec 1: `1.000 * 3`, `2,500 / 2`, `1.000 + 2,5` |
| `no-results-row-missing` | A query without results shows `[ ]` again instead of the web-search row (`EmptyComponent` in `search.widget.tsx`; added with spec 3, 2026-12-21, 155 tests) | 14 | web-search row: all ten; spec 3: all four |
| `usage-not-ranked` | How often and how recently an item was opened no longer counts in the order of the results (`rankItems` in `lib/searchRanking.ts`; added with spec 4, 2026-12-22, 161 tests) | 5 | app search: the much-used app with only the letters in order, earlier openings after a restart, prefix matches…; spec 4: `cal`, opened once yesterday against every day |
| `emoji-mode-missing` | A `:shortcode` in the search bar no longer starts emoji mode (`isEmojiMode` in `ui.store.tsx`; added with spec 5, 2026-12-22, 200 tests) | 14 | emoji mode: all seven; spec 5: all seven |
| `confirm-skipped` | Shut Down, Restart and Empty Trash run at once, without asking (`confirm` in `ui.store.tsx`; added 2026-12-28; the E2E build records their AppleScripts) | | commands that ask first |
| `item-shortcut-ignored` | Pressing an item's global shortcut does nothing (`onHotKey` in `shortcuts.store.ts`; added 2026-12-28) | | pressing an item's shortcut while Sol is hidden |
| `bookmark-ids-by-place` | A bookmark's id is its place in the browser's list again, not the browser's own id (`bookmarkIds` in `lib/bookmarks.ts`; added 2026-12-28) | 3 | bookmarks: a shortcut from before stays with its bookmark (chrome, edge, safari) |

Choices the task left open:

- **Copied text.** Spec 0 names "Enter copies `value (query)` again". Until spec 2 that was what
  `main` did, so the first patch garbled the text instead (expression first); spec 2's PR replaced
  it with the one spec 0 names, `copied-result-with-query`.
- **`onHide` on the native side.** A user notices that the query, selection and open widget
  survive hiding; that happens whether native stops emitting or JS stops listening. Native is
  the one spec 0 and `e2e-research.md` name, and it also covers any other listener.
- **Config root, safely.** The realistic regression is reverting the fork's config-root
  hook to upstream's hard-coded `/Users/<name>/.config/sol`, which would write the user's real
  config. The patch instead derives the default location from `solNative.homeDirectory`,
  which the E2E build points at the fixture's home (`<configRoot>/e2e/home`). So the sabotaged
  app reads and writes `<configRoot>/e2e/home/.config/sol` (inside the per-test temp root,
  removed afterwards) and can't reach the real `~/.config/sol`, whatever the machine. The
  app's own refusal of the real root (`E2E.configRoot`) and the driver's guard stay in place.
- **Reset's index wait**: both waits go (the `await` the step-3 fix added and the queue sync
  after it), the strongest form of "reset doesn't wait".

### The two known survivors

Neither is in the set any more; what follows is history. Both patches break a wait that guards a race, not a behaviour a user or a test can see on
demand. Both stayed in the set, marked as known survivors. Since spec 6 only `loadingbar-js-driver`
is left: `reset-skips-index-wait` went with file search, and what is said about it here is history.

- **`loadingbar-js-driver`.** The crash it brings back is a data race in React Native 0.81,
  about 1 in 2,000–3,000 tests (`e2e-step3.md`, *The app crashes*). Through the protocol the
  two drivers look the same: the tree has no colours, the screenshot doesn't draw view
  borders, and both drivers end on the same colour after the same 500 ms. What differs is
  that each JS-driven frame goes through `setNativeProps`, which only the race makes
  visible, as a crash. A stress test (mount the bar while the panel resizes, many times)
  would raise the odds but stay probabilistic, and a test that crashes by chance is a flaky
  test. One suite run (95 tests) almost never hits it; the burn-ins would, as a crash.
- **`reset-skips-index-wait`.** What `reset` waits for: `indexPaths` hops through a global
  queue (utility QoS) before it queues the indexing on the index's serial queue, and
  `hasIndexedContent` then waits on that queue. Every file search (`searchFiles`) also runs
  on that serial queue (`queue.sync`), so a search queued after the indexing waits for it
  and finds every file. The earliest observable is the first file search after `reset`, and
  the fastest a test can get there is opening the File Search widget and typing (tens of
  ms), while the hop takes well under a millisecond on an idle Mac. So with the patch the
  search still waits behind the indexing; only a heavily loaded machine that delays the
  utility-QoS hop past the test's typing would show it, by chance. Measured: against the
  sabotaged build, `file-search.test.ts` passed **150 of 150** tests in 50 runs (each test
  searches right after a reset). A faster variant (the query typed with `insert`, no wait
  for the widget) isn't a valid test: it failed on the clean build too, because it types
  before the widget is there. Making the race observable would need a protocol field (the
  index state in `reset`'s result), which tests may not assert on.

### Gaps the set showed

- `enter-not-swallowed` and `config-root-ignored` fail mostly in the *next* test's `reset`,
  not in a test about Enter or settings: the suite catches them, but the red test names don't
  point at the cause. A test that checks the field still has the focus after Enter, and one
  that loads a fixture setting right after launch, would name them. Not added: both areas'
  tests already catch the patches, and new tests need their own burn-in.
- No test pressed Escape in the clipboard or emoji widget, so a patch that broke Escape there only
  would have survived. Since step 5 `reopen.test.ts` does in the emoji picker; the clipboard widget
  is gone (spec 6).

## Mutation testing

`scripts/mutation.sh [base-ref] [pathspec ...]`:

- Finds the added or modified lines under `src/` since the merge base (committed and
  uncommitted; a renamed file counts as new) and untracked files as a whole, leaving out
  tests, `src/testing/` (the e2e bridge: no unit test reaches it)
  and `src/env*.ts`, and passes them to Stryker as `file:start-end` ranges.
- Runs Stryker **10.2.0 through `bunx`** (pinned in the script), so `package.json` and
  `bun.lock` stay untouched (other tracks edit them). Its config is
  `scripts/stryker.config.json`.
- **Test runner: Stryker's command runner** with `bun test src`. Stryker has no bun runner,
  and the Jest and Mocha runners can't run bun's `bun:test` files. The command runner uses
  mutation switching (every mutant is instrumented into one copy of the code, the active one
  picked through `__STRYKER_ACTIVE_MUTANT__`, which bun passes to the code) and runs the whole
  command per mutant, with no per-test coverage. That's fine here: `bun test src` takes about
  0.2 s.
- The sandbox holds only `src/`, `package.json` and `tsconfig.json` (`node_modules` is
  linked): copying `build/` and `macos/Pods` would take minutes. Not `bunfig.toml`: since
  step 5 it preloads `e2e/driver/preload.ts`, which isn't in the sandbox, and `bun test src`
  needs none of it. The sandbox lives
  in `build/mutation/stryker-tmp/`; Stryker removes it when it finishes, and the script
  removes what is left once Stryker has exited, also when the run is stopped (the root
  `tsconfig.json` would type-check the instrumented copies).
- Prints Stryker's table and the score against the advisory 70% line, writes
  `build/mutation/report.html` and `report.json` (an old `report.json` is removed first, so
  a failed run can't print a stale score), and exits 0 unless Stryker fails (a failing dry
  run, say).

Measured (loaded Mac):

| Sample | Mutants | Killed | Score | Time |
|---|---|---|---|---|
| `6b8ebd5 src/lib` (the fork's `clock.ts`, `SolNative.ts` lines) | 4 | 4 | 100% | 11 s (5 s in Stryker) |
| `6b8ebd5` (all the fork's `src/` changes) | 43 | 4 | 9.3% | 8 s |
| `6b8ebd5 src/lib` again on 8c255cf (step 4's `babel-plugin-istanbul` instruments only the E2E bundle; `bun test` doesn't use Babel) | 4 | 4 | 100% | 5 s |

The second sample is the honest picture: the unit tests are a handful of `src/lib` helpers,
so every mutant in a store, widget or component survives. Spec PRs that change stores will
score low until the contract suite can kill mutants.

### The contract suite (not built; estimate)

The contract suite would kill most store mutants, but it runs against a built app. A rebuild
per mutant (23–37 s, plus a 32–65 s suite) is too slow. Mutation switching avoids it, and
would need:

1. **One instrumented bundle.** Let Stryker instrument `src/` in its sandbox (the sandbox must
   then also hold `index.js`, `app.json`, `babel.config.js` and `metro.config.js`), bundle it
   once with `react-native bundle` (the E2E bundle is plain JS, not Hermes bytecode), copy the
   E2E app to `build/mutation/`, swap in the bundle and sign it ad hoc. About 30 s, once per
   run: the JS-only builds above, which are mostly the bundle phase, took 23–37 s.
2. **A seam for the active mutant.** The command runner sets `__STRYKER_ACTIVE_MUTANT__` for
   the test command, and the driver already passes its environment to the app. The E2E build
   would expose it to JS (a native constant) and `src/testing/install.ts`, which `index.js`
   imports first, would set `globalThis.__stryker__.activeMutant` before any app module runs
   (module-level mutants need that; each test file launches its own app anyway). That is a new
   launch input: it needs a `PROTOCOL.md` entry under *Launching*, must be ignored outside the
   E2E build, and brings no prompt or dev-server traffic (the bundle is embedded; nothing talks
   to Metro).
3. **A command** that runs `bun test e2e` (or, with step 4's coverage map, only the test
   files that cover the mutant's file: the mutant id maps to its file through the instrumented
   sandbox) with `SOL_E2E_APP` set to the instrumented app.

Cost: the full suite per mutant is 32–65 s; with four Stryker workers (four suites at once,
each launching its own apps) about 10–15 s per mutant. The fork's 43 mutants would take 7–11
min; a typical spec PR (20–60 mutants) 4–15 min, or about 1–3 min with the coverage map
selecting one or two test files per mutant. Fine by hand or for a PR report, too
slow for `check.sh`. Building it is a step of its own (the seam touches native, `install.ts`
and the protocol).

## Burn-in

On the final base (8c255cf, steps 4 and 5), with the E2E app rebuilt
(`./scripts/e2e-build.sh`) after the sabotage run: `./scripts/e2e-burnin.sh 20` (step 5's
script: random order, under the lock), **all 20 runs passed, 2100 of 2100 tests** (105 per
run, acceptance excluded), 69–81 s a run (median 75 s, 1493 s in all). Per-test times from
the runs' JUnit reports: median **349 ms**, 95th percentile 1.36 s, max 3.55 s. Load
averages were 11–16 from other sessions all evening, so these times are about twice a quiet
Mac's (the `check.sh` run just before: 64 s, median 297 ms; step 4's own measurement: 46 s,
median 200 ms). Seeds, in order: 414726405, 1569523521, 444309311, 1934262020, 1497418914,
439991437, 2162560728, 3949591165, 3149921393, 218354482, 2361946647, 3625397399, 925681431,
3999720244, 2905775395, 3833940709, 848918450, 3973952163, 2654003649, 3407641181.

Earlier: on step 5 (55011e6, 101 tests, quieter) 2020 of 2020, 35–53 s a run, median 165 ms;
before step 5 (95 tests, `bun test e2e --rerun-each 20`) 1900 of 1900, 704 s, median 188 ms.
The sabotage runs never touch `build/Build/Products/E2E`.

## Decisions and deviations

- **No CI files and nothing in `check.sh`:** the runner is run by hand (a nightly job ran it until
  2026-12-21).
  Since step 4, `check.sh` runs `scripts/test-affected.sh --check`: for this branch (scripts,
  docs and patches only, "not part of the app") it selected a full run only because there
  was no coverage map yet: 186 s in all, E2E build and 105 tests included, run under the
  lock. With the map in place it selects only the `@smoke` set (11 of 105 tests).
- **The runner takes the lock itself**, skips it on CI, and never waits for it.
- **Baseline first, on the same build path**, so a red patch run means the patch, not the
  machine. `--no-baseline` exists only for writing a patch and says its result proves
  nothing.
- **Patches only modify files** (the runner refuses others), so the restore is a checkout
  of the files a patch names.
- **Stryker through `bunx`, not a devDependency:** no lockfile churn across parallel tracks.
  The price is a download on the first run (cached by bun afterwards).
- Not linked from other docs: the step docs are linked from the spec's **Status** line, which
  this step doesn't edit.

## Still open

Step 7 built the red→green proof and locked `scripts/sabotage.sh`
([`e2e-step7.md`](e2e-step7.md), Part 2). Left:

- Failure artifacts cost time in sabotage runs: step 5's preload gathers them for every
  failing test, and two patches fail most of the suite. There is no switch to skip them
  without a driver change; the cost is under *Result*.

Later:

- The contract-suite mutation path (above); step 4's coverage map exists now.
- Each spec PR adds a patch for its own behaviour (spec 0 § F).
- The tests named under *Gaps the set showed*.
