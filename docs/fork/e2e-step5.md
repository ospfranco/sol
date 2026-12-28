# Spec 0, step 5: anti-flake gates and failure artifacts

Done on 2026-12-20. Step 5 of [spec 0](specs/00-e2e-test-suite.md) (§ E, and the guard-rails of
§ F); step 3 is in [`e2e-step3.md`](e2e-step3.md). Protocol version 4 (the settled fix: a
launch knob and the input order; see "Protocol version 4" below).

## Result

- **Random order:** `scripts/e2e-run.sh` runs the suite with `--randomize` and a seed it picks
  and prints; `--seed N` gives the same order again (bun prints `--seed=N` too). The suite
  passes in random order; the only order-dependent file was `spike.test.ts` (its tests read
  what the previous one typed), fixed.
- **Burn-in:** `scripts/e2e-burnin.sh [runs]` (default 20) runs the suite that many times in
  random order under the shared-Mac lock, then lists each run's seed and result and the failing
  seeds.
- **Zero retries:** no `--retry`, `{ retry }` or `retry =` in the tests, `bunfig.toml` or the
  scripts (checked), and `e2e-run.sh` refuses `--retry`. No script reruns a failing run.
- **Quarantine:** `e2e/quarantine.json` (empty). A quarantined test still runs, in a separate
  run whose failures are reported, not gating. The gate fails on a malformed entry and on one
  older than 7 days; a run fails on an entry that doesn't name exactly one test.
- **Guard-rails** (`scripts/e2e-gates.sh`, one line in `check.sh`, no app needed): no skips,
  `.only`, `.todo`, `.failing` or retries in e2e tests; test-mode code only in the listed
  seams; every test asserts something user-visible; the acceptance lock (now over these
  guard-rails too); the quarantine; the sweep; and the tests of this tooling.
- **Failure artifacts:** every failing e2e test leaves the tree, effects, clipboard, test
  errors, window state, a panel screenshot, the debug dump, the app's logs and its last bridge
  commands in `build/e2e-artifacts/<run>/<file>/<test>/`, and prints the folder.
- **Sweep:** config roots abandoned by killed runs are removed at the start of each run (and
  by the gate); a live run's root never is.
- The suite has 103 tests now: the 95 of step 3, `artifacts.test.ts` (6), which proves the
  artifacts on tests that fail on purpose, and `settled.test.ts` (2), the regression tests of
  the settled flake (below).
- **The settled flake** seen on CI is fixed in the bridge: `settled` (and `click`, `reset`)
  no longer answer before the app has handled typed text, and a key pressed after typed text
  no longer reaches the app's logic before that text. See *The settled flake*.
- **The search flake** seen on CI after step 4 is fixed in the bridge too: `key`, `type`,
  `show` and `hide` act only once the app has caught up with what came before, its own hide
  included, and `show` and `hide` settle (protocol version 6). `settled.test.ts` has 4 more
  tests for it (6 in all; the suite on `main` had 105, now 109). See *The search flake*.

## Using it

### `scripts/e2e-run.sh`: one run

```sh
./scripts/e2e-run.sh                              # the whole suite (e2e), random order
./scripts/e2e-run.sh --seed 3398291358            # that run's order again
./scripts/e2e-run.sh --parallel 1                 # one file at a time
./scripts/e2e-run.sh e2e/characterization/search.test.ts -t @smoke
./scripts/e2e-run.sh --rerun-each 20 e2e/characterization/clipboard.test.ts   # burn in a file
```

In order: sweeps abandoned config roots; checks `e2e/quarantine.json` (malformed or expired:
nothing runs, exit 1); runs the selection in random order without the quarantined tests (this
run is the exit code; when every selected test is quarantined it has nothing to run and passes);
checks that each quarantine entry in the selection names exactly one test, in its own file (from
that run's JUnit report, which lists the left-out tests too; otherwise the run fails: a typo or
a renamed test would leave the entry quarantining nothing, a duplicate name would leave out
another test); runs the quarantined tests in the selection on their own (reported, never
gating); prints a summary: seed, time, tests, median and slowest test, failed tests and the
artifacts folder. Each run gets `build/e2e-artifacts/<time>-seed<N>-<pid>/` with bun's JUnit
report (`junit.xml`) and the artifacts of its failures; runs older than 7 days are deleted.

**Parallel runs.** Test files run side by side, each in a bun process and an app of its own; the
tests of one file never do. By default that is one file per three cores, at most 4 (3 on a 10-core
Mac, 1 on a CI runner with 3). `--parallel N` sets it. A seed gives the same order within each
file; which files overlap depends on how long each takes.

Options: `--seed N`, `--parallel N`, `--quarantine FILE` (another quarantine file), `--artifacts DIR` (another
run folder). Everything else goes to `bun test` as it is: test paths, `-t`, `--rerun-each`,
`--timeout` (15 s if not given: [`e2e-step7.md`](e2e-step7.md) → *The time limit*; also passed to
the failure artifacts as `SOL_E2E_TEST_TIMEOUT`, so they can tell a timeout), `--bail` (a count
only as `--bail=N` or a number right after it). With no path it runs `e2e`.
Paths of files outside `*.test.ts` need `./`, as in bun.

**Under Track A's `scripts/test-affected.sh`:** call it with the selected files and filters,
e.g. `./scripts/e2e-run.sh e2e/characterization/search.test.ts e2e/protocol.test.ts -t @smoke`,
or `--rerun-each 19 <new test files>` for the passes new tests still miss. Its exit code is the
blocking run's. A quarantined test whose file is in the selection runs in the non-blocking
part; `-t` applies to both parts (the wrapper combines it with the quarantine's names).

### `scripts/e2e-burnin.sh`: consecutive runs

`./scripts/e2e-burnin.sh` (20 runs) or `./scripts/e2e-burnin.sh 5 e2e/characterization`.
Takes the lock `$TMPDIR/sol-e2e-burnin.lock` (`mkdir`, its pid inside; removed on exit, Ctrl-C
and kill: Ctrl-C stops the run in progress too, a `kill` of the script lets it finish first) and
refuses to start while someone else holds it; a lock whose pid is gone (a burn-in
killed with `-9`) is taken over, a lock without a pid (someone's plain `mkdir`) never is. Two
burn-ins that find the same stale lock don't both take it: the takeover happens under a second
lock (`$TMPDIR/sol-e2e-burnin.lock.takeover`), which checks the pid again first; the other one
reports the lock taken. It
runs all runs even after a failure (to give the whole picture), prints one line per
run (`run 3/20 seed 123: pass (31 s; tests: 100, …)`, with the failed tests and artifacts
folder under a failing run), and ends with `all 20 runs passed` or the failing seeds. Exit 1 if
any run failed. Each run's full output is in `build/e2e-burnin/<time>/run-N.log` (or
`$SOL_E2E_BURNIN_LOGS`), with `summary.txt`.

### Proving a test stable

`test-affected.sh` (so `check.sh` and CI too) burns a new or changed test in once, not on every
check. The ledger, `build/e2e-coverage/stability.json` (gitignored, one per worktree; delete it to
prove everything again), holds each test's passes in a row. `e2e/affected/stability.ts` has the
rules, `e2e-run.sh` does the recording.

- **20 passes in a row prove a test stable**, spread over any runs and app builds. It then isn't
  burned in again until it changes or fails.
- **An edit starts the count again:** of the test, or of what is around it in its file (imports,
  helpers, the fixture, its own describes). Other tests and describes don't count, nor do comments
  and layout, nor a change of the app or the driver.
- **A failure in any recorded run starts it again too,** and the next check burns the test in even
  if the change doesn't touch it. An edit doesn't clear the failure: it is the supposed fix.
- **More than 10 tests failing in one run have a shared cause** (a broken driver or app, a hung
  machine, bun killing the app under a whole file). Tests still being proven start again at 0;
  what was stable, or presumed so, stays that way. So a check repeats at most its
  own new or changed tests and 10 failed ones per run, not the whole suite. The price: a flake that
  takes down a file of more than 10 tests shows only as the red run; so does a stable test that
  flakes in the same run as such a file.
- **A failure that is no test's own counts for every test it may concern,** and each of those counts
  towards the 10. A hook that fails (`setupSol` launches the app in one): the selected tests of its
  file. A file that doesn't load, in any pass: all its tests. A red run that shows neither: every
  test that ran.
- **A test unchanged since the base** with no failure on record is presumed stable.
- **A quarantined test isn't burned in or recorded.** A failure from before counts once it is out.
  A test made in a loop isn't burned in while any of its names is quarantined, and the passes of
  its other names don't prove it.
- **Recorded are only runs of `e2e/**/*.test.ts` on an app `test-affected.sh` built from the
  sources as they are** (`--build-only` is enough). Not with `$SOL_E2E_APP` set: the red→green
  proof and the sabotage set fail on purpose. On an app of unknown sources nothing is recorded, so
  the burn-in runs every pass, each time. A red run that can't be recorded says so.

**What the passes show.** With 95% certainty, 20 passes catch a test that fails 1 time in 7 or
more. That a test failing less often gets through is a risk taken on purpose (2026-12-21: 100 passes for a test that
passed and failed on one build, and a nightly of 20 full runs, were dropped as too much for a
project with one developer). If flakes get through, raise `PASSES` in `stability.ts`. Rarer ones,
and an app change that makes an unchanged test flaky, show up as a red run on a pull request or
`main`, or in `e2e-burnin.sh` by hand.

**It never turns red into green.** The run with the failure stays red, and passing 20 times
afterwards doesn't say what went wrong: find the cause first (below).

On CI the ledger is a small cache of its own: [`e2e-step7.md`](e2e-step7.md) → *What CI runs when*.

### `scripts/e2e-gates.sh`: the guard-rails

`check.sh` runs all of them (`== e2e gates`); one or more by name:
`./scripts/e2e-gates.sh seams asserts`. The checks are in `e2e/tools/gates.ts`.

| Check | Fails when |
|---|---|
| `patterns` | an e2e test or the driver (not `e2e/tools/`) uses `test`/`it`/`describe` `.skip`, `.only`, `.todo`, `.failing`, `.if`, `.skipIf`, `.todoIf` or `xit`/`xtest`/`xdescribe`; an e2e test uses `.each`, `.concurrent` or `.serial` (the preload doesn't wrap them, so their failures would leave no artifacts: see *Decisions*); a test (not the driver, whose `click` retries while covered) has the word `retry`; `bunfig.toml` sets `retry`; a script in `scripts/` passes `--retry`. Comments mentioning "only" or "skips" are fine. |
| `seams` | a file in `src/`, `macos/sol-macOS/` or `index.js` that isn't listed in `e2e/tools/test-mode-seams.txt` refers to the E2E test mode in code (comments don't count; `//` inside a string isn't one): `SOL_E2E` and `SOL_E2E_…` (`SOL_E2E_TOKEN`, …), `E2E.<member>`, `SolE2E`, `E2EBridge`/`E2ESeams`, `e2e…` bridge methods and constants, `getConstants().e2e`, imports of `src/testing/`. The list is today's 22 entries (the `Testing/` folders and the upstream files with a `// Fork:` hook). |
| `asserts` | a test in an e2e `*.test.ts` file asserts nothing user-visible, or can't be checked. What counts, directly or through a function of the same file: a driver expectation (`sol().expectRow`, `a.waitForText`: an `expect…` or `waitFor…` method), or `expect(x)` / `waitFor(probe)` where `x` or the probe reads the app through the driver (`tree`, `textsOf`, `byId`, `clipboard`, `effects`, `errors`, `window`, `screenshot`, `watchFrontmost`; not the replies of `reset`, `clock` or `effectsMark`, which are setup and bookkeeping), also through a variable of the file (`const { rows } = await sol().tree()`). `expect(true).toBe(true)` doesn't count. Covers `test`, `it`, their modifiers (`test.serial`), `test.each(…)(…)`, and a body given by name (`test("x", checksRow)`); a body it can't read (imported) is reported. Exemptions, with a reason each: `e2e/tools/assertion-exemptions.txt` (a file, or `file > test name`); an exempted test must still assert something. |
| `acceptance` | since the merge base with `origin/main`, committed or not, something under `e2e/acceptance/`, `e2e/driver/`, `e2e/sabotage/` or `e2e/tools/` (these guard-rails), or `scripts/e2e-gates.sh`, `e2e-run.sh` or `e2e-burnin.sh` changed, or `bunfig.toml` changed other than by removing a spec's own `e2e/acceptance/spec-NN.test.ts` line, and no commit since then has `[acceptance-change]` in its message. Also, tag or not: `scripts/check.sh` no longer calls `./scripts/e2e-gates.sh` (anywhere in it; commented out or `|| true` doesn't count), since `check.sh` itself isn't locked. Without a merge base with `origin/main` it says it skipped, except on CI (`CI` set), where it fails: a shallow checkout would otherwise pass every PR. |
| `quarantine` | `e2e/quarantine.json` is malformed or has an entry older than 7 days. |
| `sweep` | never; it reports the abandoned config roots it removed. |
| `tools` | the tests of this tooling (`bun test e2e/tools --path-ignore-patterns=`) fail. |

### Quarantining a flaky test

A test is **flaky** when it fails and then passes on the same code: in a burn-in run, or when
a run fails and the same seed passes. Nothing reruns a failed test, so a flake always shows as
a red run; the ledger (above) then asks for 20 passes. Find the cause; to quarantine it until then:

1. Open an issue with the seed, the failing run's artifacts folder and what they show.
2. Add an entry to `e2e/quarantine.json`, in a PR of its own:
   ```json
   [{ "file": "e2e/characterization/search.test.ts",
      "test": "keyboard navigation > Down moves the selection",
      "issue": "https://github.com/weaselandfox/sol/issues/12",
      "since": "2026-12-20" }]
   ```
   `test` is the full name as bun prints it after `(fail)`. `issue` is an issue link
   (`https://…/issues/…`, or Linear's `…/issue/…`), `since` the day (`YYYY-MM-DD`).
3. Fix the test (or the app) within 7 days and remove the entry; on the 8th day the gate fails.

### Failure artifacts

On a failure the output shows `e2e artifacts (failed): build/e2e-artifacts/<run>/<file>/<test>`
after bun's error. The folder holds:

| File | What |
|---|---|
| `error.txt`, `summary.json` | The failure, the test, why it was gathered (`failed`, `timed out`, `reset failed`, `failed after the test`), the app's pid and config root, and what couldn't be gathered |
| `tree.json`, `effects.json`, `clipboard.json`, `errors.json`, `window.json` | What the protocol commands of the same names returned (test errors read without clearing them) |
| `screenshot.png` | The panel (the protocol's `screenshot`) |
| `debug-state.json` | The `state` dump, for debugging only |
| `app.log`, `app.err.log` | The app's stdout and stderr, copied before the driver deletes the config root |
| `commands.json` | The app's last 50 bridge commands with arguments, replies or errors and times; a command repeated with the same arguments (a wait polling `tree`) is one entry with `repeated` |

With two apps (the spike), each gets an `app-N/` subfolder. Each command has a 1 s limit (the
screenshot 2 s), all are sent at once. Gathering happens after the test, in `afterEach` hooks,
whose time doesn't count against the test's limit: a test that fails just before its limit is
still reported with its own error, not as a timeout, and nothing that goes wrong while
gathering replaces that error (`artifacts.test.ts` proves it with a wait failing 0.7 s before
the limit and gathering slowed past it by `SOL_E2E_SLOW_GATHER`, a hook for that test only). A dead app still yields its logs and command history; a test bun stops at its
time limit too, but by then bun has killed the app it started (`killed 1 dangling process`), so
those artifacts hold the logs and the commands only. A reset that fails before a test leaves
`<file>/reset-failed/`; a launch that fails, `<file>/launch-failed/` (also named in the error).
Without the wrapper, a plain `bun test e2e` writes to `build/e2e-artifacts/<time>-<pid>/`.

### The sweep

The driver names each config root `$TMPDIR/sol-e2e-<pid of bun>-XXXXXX`; the app writes its own
pid to `e2e-bridge.json` there. `bun e2e/driver/sweep.ts` (run by `e2e-run.sh` and the gate)
removes a root only when no running process has it in its arguments, its app isn't running,
and its bun process is gone (a pid now used by a program other than bun counts as gone). Roots
in the old format, without a pid, go only when untouched for over an hour and in no process's
arguments (the app is started with `-SolConfigRoot <root>`).

## Decisions and deviations

- **The artifacts hook is a preload, not only a hook in `index.ts`.** bun's `afterEach` gets
  neither the test's name nor whether it failed (`onTestFinished` neither; checked in bun
  1.4.5), and gathering after every test would cost each test a screenshot. So
  `e2e/driver/preload.ts`, loaded by `bunfig.toml` for every `bun test`, replaces `test`, `it`
  and `describe` of `bun:test` (`mock.module`) with wrappers that know the full name and note
  what the body threw, then rethrow the same error at once. The gathering is done afterwards by
  a global `afterEach` (15 s limit) and, first, by `setupSol`'s `afterEach` (before its
  test-errors check clears the errors): bun budgets a hook separately from the test (checked in
  bun 1.4.5: a body failing at 1.7 s of a 2 s limit, then a 1.5 s hook, reports the body's
  error). Tests are unchanged. In `index.ts` the hooks are: the command log in `send`,
  registering running apps, the root's name, and gathering in `setupSol`'s hooks and on a
  failed launch. Costs: a passing test pays nothing but the command log (0.4 µs a command);
  one more frame in failure stacks (`preload.ts`). bun's modifiers (`.each`, `.concurrent`,
  `.serial`, `.skip`, …) are passed on unwrapped, and a test with a `done` callback isn't
  wrapped. A failure in a test made by `.each`, `.concurrent` or `.serial` would leave no
  artifacts (and `describe.each` would drop its name from theirs), so the `patterns` gate
  refuses them in e2e tests; none is used today. To allow one later, wrap it in `preload.ts`
  like `test` (and lift it from the gate) rather than exempting a file. `bun test src` runs
  with the preload too and is unaffected (65 tests, same results).
- **The time-limit case** is detected two ways: the body throws after the test's own limit (a
  number or `{ timeout }` as the third argument, else the limit
  `e2e-run.sh` sets, else bun's 5 s; a plain `bun test --timeout` isn't seen), or `afterEach` finds
  the body still running.
- **`artifacts.test.ts` is part of the suite,** so every full run (and every run Track A
  selects for a driver change) proves the artifacts still work. It costs about 5 s (two app
  launches in a child `bun test`). Its fixtures, `e2e/tools/fixtures/*.fixture.ts`, aren't
  named `*.test.ts`, so no run picks them up by accident.
- **The tooling's tests (`e2e/tools/*.test.ts`) are not e2e tests of Sol:** `bunfig.toml`
  leaves them out of `bun test e2e`, and the gate runs them (a few seconds; they need no app).
  `e2e/tools/` is outside the test checks (`patterns`, `asserts`), since its fixtures contain
  what those checks reject.
- **Quarantine split by test name:** bun has no "exclude this test", so the blocking run gets
  `-t '^(?!(?:<names>)$)'` and the non-blocking one `-t '^(?:<names>)$'`. bun's `-t` sees a
  full name with its parts joined by spaces, so another test with the same name, or one that
  only differs in where the ` > ` falls (`x > a b` and `x a > b`), would be left out too: the run
  fails then (and when the name matches no test). What remains: the check covers the files of
  the run (a test outside the selection isn't run anyway), and only the names as bun reports
  them. bun exits 1 when `-t` matches nothing; the wrapper treats that as a pass only when bun
  said its `-t` "matched 0 tests" and the report shows every selected test filtered out by the
  quarantine and the quarantine run did run tests (a file that fails to load, or a `-t` typo
  that matches nothing, stays a failure). To read that message the wrapper passes bun's output
  through itself (colours kept on a terminal), writing each piece before reading the next and
  setting the exit code instead of calling `process.exit()`, so a slow reader of a pipe still
  gets all of it, with the summary last.
- **The acceptance lock covers the guard-rails themselves** (`e2e/tools/`, the three
  `scripts/e2e-*.sh`), so a feature PR can't weaken a check, an exemption or the seams list
  without `[acceptance-change]`. `e2e/quarantine.json` stays open: quarantining a flaky test is
  an ordinary PR (and expires on its own).
- **`asserts` counts user-visible assertions only,** so `expect(true).toBe(true)` or an
  assertion on a local constant doesn't pass. Of the 95 existing tests, every one passes
  except two protocol tests that assert the bridge's error replies (the protocol's contract,
  not something a user sees): `protocol.test.ts > click > fails for an element that isn't
  there` (click on nothing) and `protocol.test.ts > reset > fails when test errors arrive after
  the previous test ended` (reset's reply). Both are listed by name in
  `e2e/tools/assertion-exemptions.txt` with that reason, as is `artifacts.test.ts` (it asserts
  on the files a child run left).
- **Expiry:** an entry from day D passes through D+7 and fails from D+8 ("older than 7 days").
  The day is the local date; `SOL_E2E_TODAY=YYYY-MM-DD` overrides it (for the tests).
- **An expired or malformed quarantine stops `e2e-run.sh` before it runs anything,** like the
  gate: there is no point in a run that can't count.
- **`testID` is not a test-mode branch** and isn't in the seams list: spec 0 adds identifiers
  to the UI as `testID`s, and feature specs will add more.
- **The acceptance lock also counts uncommitted and untracked files,** so `check.sh` catches a
  change before it is committed. This branch's driver and `bunfig.toml` changes carry
  `[acceptance-change]`.
- **The burn-in continues after a failing run** and reports all of them, since the caller
  wants every failing seed, not just the first.
- `check.sh` got one line: `echo "== e2e gates"; ./scripts/e2e-gates.sh || fail=1`.
- **The seams check strips comments with a small scanner** that knows `'…'`, `"…"` and `` `…` ``
  strings, so `"http://x // y"` keeps its `//`. It doesn't know regex literals or Swift's
  `"""` strings; a `//` inside those is cut as a comment (it can only hide a pattern after it
  on that line, not invent one).

## The settled flake

Seen once by Track D's CI (GitHub run 50634438069, a slower hosted macOS runner): 1 of 95
tests failed, `calculator.test.ts` "Today: units of length…": `result("5 kg to lb")` read the
previous query's row (100 km → mi). `result()` is `press("cmd+a")`, `type(query)`,
`settled()`, then `textsOf("search-temporary-result")`, so `settled` had replied before the
app showed the new query.

**Root cause: `settled` overtook the typed text inside the app.** Typed text and the
bridge's requests reach JS by two paths with no order between them:

- The text field's change event (`RCTTextInputComponentView.mm:614-630`, `textInputDidChange`
  → `TextInputEventEmitter::onChange`) goes into Fabric's event queue
  (`EventQueue.cpp:29-84`), which only flags that a beat is wanted (`EventBeat.cpp:21-26`).
  The beat that hands the queue to the JS thread is scheduled when the main run loop is about
  to wait (`AppleEventBeat.cpp:24-28`, a `BeforeWaiting` observer of order 0 created in
  `RCTSurfacePresenter.mm:261-264` and `PlatformRunLoopObserver.mm:54-79`; `EventBeat.cpp:44-80`
  then calls `runtimeScheduler.scheduleWork`).
- The bridge's requests go out as a device event (`SolEmitter.dispatch` →
  `RCTEventEmitter.m:66` → `RCTCxxBridge.mm:1357-1394`, `enqueueJSCall`), queued for the JS
  thread at once.

Both end in the same FIFO JS queue, but the beat only enters it once the main run loop is
about to wait. In detail: Sol runs React Native in bridge mode (`AppDelegate.swift`,
`bridgelessEnabled()` returns false), so the runtime scheduler is
`RuntimeScheduler_Legacy` (`RuntimeScheduler.cpp:26-30` picks it unless
`enableBridgelessArchitecture`, which defaults to false; `RCTReactNativeFactory.mm:343-346`
overrides the flags for a stable release only when bridgeless is on). Its `scheduleWork`
calls the runtime executor directly (`RuntimeScheduler_Legacy.cpp:28-44`): the bridge's
executor (`RCTSurfacePresenterBridgeAdapter.mm:45-57`) goes through `RCTCxxBridge invokeAsync`
(`RCTCxxBridge.mm:1566-1574`) and the instance's JS call invoker (`Instance.cpp:330-362`) to
`NativeToJsBridge::runOnExecutorQueue` (`NativeToJsBridge.cpp:288`). `enqueueJSCall` goes
through `Instance::callJSFunction` (`Instance.cpp:236-243`) and
`NativeToJsBridge::callFunction` (`NativeToJsBridge.cpp:171-181`) to the same
`runOnExecutorQueue`. Both end in `RCTMessageThread::runAsync`
(`RCTMessageThread.mm:38-46`, `CFRunLoopPerformBlock` on the JS thread's run loop, first in,
first out). A beat already scheduled but not yet run stays ahead: events queued meanwhile
don't schedule another (`isBeatCallbackScheduled_`, `EventBeat.cpp:55-59`) and are flushed
when that earlier beat runs. Under bridgeless (`RuntimeScheduler_Modern`) the beat would be a
task in the scheduler's own queue, and a task pushed while its event loop is already scheduled
runs in that earlier loop (`RuntimeScheduler_Modern.cpp:220-251`), so the order would hold
there too. While the main thread is kept busy (a handled run loop source skips the
"about to wait" step of that loop turn: CFRunLoop notifies `BeforeWaiting` only when it
didn't just handle a source), a `settled` sent meanwhile is queued first: JS answers it, and
`textsOf` reads the old screen. On a fast idle Mac the main run loop goes idle between
`type`'s reply and `settled`'s arrival, so the beat always went first; under load it may not.
JS's own `settle` (a microtask and two animation frames) doesn't help: with the main loop
busy, those frames passed in 1–3 ms.

**Reproduced.** An E2E-only knob, `SOL_E2E_BUSY_AFTER_INPUT_MS` (read at launch by
`E2EBridge.swift`), keeps the main run loop busy for that long after `key` and `type` with a
run loop source that keeps signalling itself: the main queue and timers still run, but the
loop never gets to "about to wait". With the knob at 300 ms and the fix switched off
(an experiment-only switch, not committed), `settled` answered in 1–3 ms and the result
still showed the previous query ("2+2" → 4 while "3*3" was typed), the CI failure exactly;
with the fix, `settled` took about 300 ms and showed the new result every time.
CPU load alone did not reproduce it here: with 12 `yes` processes (load average up to 48)
`calculator.test.ts --rerun-each 30` passed 390 of 390 without the fix, and again with it;
one full random-order run under that load passed too (seed 2604796225, 102 tests, 58.1 s).
What the race needs is a main thread that keeps working through the moment it would go idle,
not a slow CPU as such. The hosted CI runner presumably met it (what kept its main thread
busy isn't known); this Mac under `yes` doesn't. The knob makes that condition on purpose.

**Fix (option a: make `settled` keep its promise).** The bridge sends every request to JS
from a one-shot `BeforeWaiting` observer ordered after React Native's (`CFIndex.max`), so
the request enters the JS queue after the beat that carries the UI events received before
it, and JS handles them first. It is in `askJS` (`E2EBridge.swift`), so it covers `settled`,
`click` (which settles first) and `reset` (its quiesce `idle` and `resetBegin` /
`resetLoad`). If a request times out before the main run loop ever went idle, the late
observer sends nothing (nobody waits for the answer). Cost: one main run loop turn per
request on an idle loop; under load the request waits until the loop next goes idle (the
point of the fix); the burn-in medians are
unchanged within noise. Option b (helpers poll after `settled`) was not chosen: it can't
work for reads that expect no result (`result(…)` returning `undefined`), it would leave every
other read after `settled` exposed, and it would weaken what `PROTOCOL.md` promises.
`PROTOCOL.md` § Settled now says that input the UI framework still holds counts as received,
and why.

**Keys overtook typed text the same way.** Sol's key handling (`HotKeyManager`'s local keyDown
monitor → `SolEmitter.keyDown`) sends its event to JS with `enqueueJSCall` too, at once, while
the text typed before it may still sit in Fabric's queue. Under load, `type("3*3")` then
`press("enter")` copied the previous result: the Enter key reached JS before "3*3" did. The
bridge now delivers `key` and `type` from the same observer: a command's keys are pressed only
once Fabric has passed on the UI events queued before it, and the command replies after its
last key. The delivery runs after Fabric's observer of that loop turn, so the bridge wakes the
main run loop after it: the next turn passes on what it queued. A `type` delivers all its keys
in that one turn, as before. One turn per character (as a slow typist's keys arrive) was
tried: JS then handled and rendered every character on its own. 60 × (`press("cmd+a")`, `type`
of 5 to 17 characters, `settled`) took 3.0 to 3.6 s that way, against 1.6 to 1.8 s with one
turn per `type` and the same with no ordering at all (one experiment build, the three back to
back; not under the lock, as another session held it, so noisy), and a 3-run burn-in of the
per-character version took 42 to 44 s a run, median per test 190 to 199 ms. That cost buys an
order no test relies on (a key's handler seeing the characters typed before it in the same
command), so `PROTOCOL.md` says the keys of one `type` arrive together. `click` was already
covered (it settles first), and `type` after `key` keeps its order because the key's event is
in the JS queue before `key` replies. `PROTOCOL.md` § Settled now states the rule: commands
that deliver input keep their order with input sent before them.

**Protocol version 4.** The launch knob is a new duty for any implementation (a rewrite at
version 3 would ignore it, and `settled.test.ts` would fail although the rewrite keeps the
guarantee), and the input order is a new promise, so `PROTOCOL.md` now says version 4 and
documents the knob under *Launching*, by its behaviour. Track A's branch, not landed yet,
also takes 4 (for `coverage`); whichever lands second takes 5. The bump is its own commit.

**Regression proof:** `e2e/settled.test.ts` launches its own app with the knob at 300 ms and,
for three queries, reads `textsOf` straight after `settled` and checks that `settled` took at
least 150 ms (so the knob really held the text back). With the fix switched off it fails
(stale result, `settled` in 1–3 ms); with it, it passes. Its second test types "2+2", settles,
selects all, types "3*3" and presses Enter at once, then checks the clipboard holds `9 (3*3)`.
With keys delivered straight away (an experiment-only switch, not committed) it failed 6 of 6
runs with `4 (2+2)`; with the fix it passed 6 of 6, and 6 of 6 again once `type` went back to
one turn (above). The file costs about 3 s (one launch, a reset per test, the busy windows).
The driver's `Sol.launch` gained an `env` option for this (E2E-only knobs).

**Sweep: reads right after an action, without a driver wait.** Every `textsOf`, `tree`,
`byId`, `clipboard`, `effects`, `window`, `screenshot` or `errors` call in the e2e tests,
with the driver call before it (found with a small TypeScript-AST script over the test files):

- After `settled()` (directly or in a helper that ends with it), covered by the fix:
  `calculator.test.ts:16` (`result`), `clipboard.test.ts` `entries()` after `settled`,
  `emoji.test.ts:78`, `file-search.test.ts:59`, `network.test.ts:69`,
  `quick-links.test.ts:98,108`, `scripts.test.ts:46`, `search.test.ts:117,149,150,163`,
  `settings.test.ts` (`search()` ends with `settled`), `protocol.test.ts:75,127,326`, and in
  the not-yet-enabled acceptance tests `spec-01.test.ts:15`, `spec-04.test.ts` (`search()` then
  `rows()`), `spec-05.test.ts:42,61,72` (`search()` ends with `settled`).
- After a driver wait (`expectRow`, `expectElement`, `expectEffects`, `waitForText`, `waitFor`)
  on the same screen: anchored by the wait, not affected (31 reads, e.g. `emoji.test.ts`
  `emojis()` after `waitForText`, `spec-03.test.ts` `texts()` after `expectRow`).
- After `reset` (start of a test): `protocol.test.ts:58-62`; `reset` ends with its own settle,
  covered.
- After an action whose result is native state, not JS: `protocol.test.ts:136` (`clipboard`
  after ⌘C: the field editor copies synchronously on the main thread), `spike.test.ts:43`
  (`window` after `show`), `spike.test.ts:93` (an `effects` baseline right after `show`),
  `spike.test.ts:82,88,96` (after `press`, each behind a `waitFor`).
  Not affected.

None needed a change beyond the fix.

**Sweep: a key straight after typed text.** A scan of the test files for `press` right after
`type` (no wait between them) found `scratchpad.test.ts:22-23` (type, then Enter),
`quick-links.test.ts:64-65` (type, then Tab) and `protocol.test.ts:133-134` (type, then ⌘A,
which the field editor handles natively). The first two were exposed to the same race; the
bridge fix covers them, so none needed a change.

## The search flake

Seen once by Track D's CI on `main` at `8c255cf` (GitHub run 50652972028, a hosted runner,
the app slower since step 4's coverage): `search.test.ts` "prefix matches list
alphabetically until one is used; then it comes first" timed out at its second `expectRow`
(line 66): `search-row-0` stayed empty for 2 s. The same test passed at `c7bf3ff`. The failure
artifacts showed what happened: the test typed "cal", pressed Down and Enter (the app
launched Calendar and hid itself), then `show`, ⌘A, `type("cal")` and `settled` (145 ms),
and for the next 2 s the field and the app's query (`debug-state.json`) were both empty. Not a
slow app, so not a 2 s limit that is too tight: the typed text was wiped.

**Root cause: typed text overtook the panel's onHide inside the app.** The app's `onHide`
(`src/stores/ui.store.tsx:915-925`) clears the query. `PanelManager.hideWindow`
(`macos/sol-macOS/managers/PanelManager.swift:44-49`) sends it to JS as a device event
(`SolEmitter.onHide` → `enqueueJSCall`), queued for the JS thread at once; `showWindow` sends
`onShow` the same way. Typed text goes the other way, through Fabric's event queue and a beat
(see *The settled flake*). A beat that is already in JS's queue takes every event queued until
it runs (`isBeatCallbackScheduled_`, `EventBeat.cpp:55-59`). So when JS is busy and a beat from
before the hide is still waiting in its queue, text typed after `show` joins that beat and
reaches JS before `onHide` and `onShow`: JS sets the query to "cal", then `onHide` clears it,
and the render of "" also clears the field (its event count matches by then). The input-order
fix of *The settled flake* didn't cover this direction: it kept typed text ahead of what is
sent after it, not behind what was sent before it.

Confirmed with a JS-side trace (an experiment, not committed: the app recorded `onHide`,
`onShow` and every `setQuery` as effects). In a passing run JS saw `hide`, `onHide` (query
cleared), `show`, `onShow`, then "c", "ca", "cal". In the three local failures (below) the
`hide` and `show` effects were recorded on the main thread before the typing, but JS saw "c",
"ca", "cal" first, then `onHide` (query cleared) and `onShow`: the CI failure exactly.

**Real users** can in principle hit the same race: Sol launches something with Enter and
hides, the user brings Sol back with the hotkey and types, all while the JS thread is still
busy with work from before the hide and a beat is waiting in its queue. The typed text then
disappears. A person takes far longer than the test's 5 ms to reopen Sol and type, so this
needs a JS thread stalled for that long (heavy load); it has not been reported. It is an
ordering property of React Native (device events and Fabric events have no order between
them) that the app's `onHide` exposes. This step fixed the test seam only; the app got its own
guard later (*The app's guard*, below).

**Reproduced.** Under CPU load (12 `yes` processes, load average up to 72, holding the lock),
`bun test e2e/characterization/search.test.ts -t "prefix matches" --rerun-each 40` failed 3
of 40 on `main`'s code with exactly the CI symptom; without load, 40 of 40 passed. With the
fix, the same two runs passed 40 of 40 each (the loaded one at load average up to 161). A new knob
makes it deterministic: `SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS` keeps the JS thread busy for that
long after each `key` and `type` (the bridge queues a `busy` request to JS), as a slow JS
thread is under load.

**Fix (test seam).** `key`, `type`, `show` and `hide` now act only once JS has caught up: the
bridge first sends JS a `caughtUp` request (after Fabric has passed on its queued events, as
every request does) and acts when JS answers. By then JS has run everything queued before,
including any beat from before and the app's own `onHide`, so the input's events start a new
beat behind them. `show` and `hide` then also settle before replying, as a user of the global
hotkey only types once the panel is there: the app has handled `onShow` / `onHide` and
rendered what they changed (the cleared field), so what is typed next lands in the field the
app shows. `click` already settled first. `PROTOCOL.md` § Settled states the rule for all of
them (input and the panel's changes act only once the app has caught up with everything before
them, what the app did on its own included), the `show` and `hide` rows say they settle, and
§ Launching documents the new knob by behaviour. The guarantee is new for an implementation, so
the protocol goes to version 6, in its own commit. Cost: one JS round trip per `key` and
`type`, and a settle per `show` and `hide` (see *Timings*).

**Regression proof:** `e2e/settled.test.ts` gains, in its busy-main-thread app and in a second
app with the busy-logic knob at 300 ms, two tests each: type "cal", hide the panel (with `hide`,
or with Escape, the app hiding itself), `show`, type "x", `settled`, then the field must hold
"x" and the panel be visible. With the old order (an experiment-only switch, not committed,
that delivered as before this fix) all four failed in each of 5 runs: "calx" twice (the hide's
clearing came before the text typed before it, or too late for the field), the panel hidden at
the end (the app's `onHide` after `onShow`), and, with the busy JS thread and Escape, an empty
field: the CI failure. With the fix all six tests of the file passed in each of 4 runs.

**Sweep: input right after `show`, without a settle.** Every `show` in the e2e tests, with the
driver call after it: only `search.test.ts:64` (the flaky test: `show`, then `search`, which
types before it settles) typed straight after the app had hidden itself. Every other `show` is
followed by `settled` (`clipboard.test.ts:13`, `emoji.test.ts:10`, `scratchpad.test.ts:10`,
`search.test.ts:137`, `settings.test.ts:10`, `window-manager.test.ts:11`, `protocol.test.ts:268,280`,
`spike.test.ts:51`, `spec-03.test.ts:41`, `spec-04.test.ts:32`, `spec-05.test.ts:54`), whose
request also runs after the waiting beat and the `onHide`, or by a wait with no input
(`search.test.ts:127`). Keys after typed text whose own JS handler could be overtaken the same
way (`scratchpad.test.ts:22-24`, `quick-links.test.ts:64-66`) are covered by the same fix; in
both the key's handler doesn't depend on the text. No test needed a change.

### The app's guard

Added on 2026-12-21 (branch `fork/keep-text-on-reopen`), so real users don't lose text either. Two
things went wrong when Sol came back while JS was still busy with the hide: the late `onHide` wiped
the new text, or the new text landed behind the old one ("calx"), because the field was only
emptied once JS got to it. Two changes, each needed:

- **The field is emptied as the panel hides.** `solNative.hideWindow()` tells native to do so
  when a `MainInput` is on screen and no result is showing (a calculator result keeps its query,
  as before). `PanelManager.hideWindow(emptyField:keepTyped:)` hides first, so nothing flickers,
  then deletes the text through the field editor, as the user would. JS thus gets the deletion
  through Fabric, in order: after the text typed before the hide, before what is typed next. It
  also drops the field's undo history, so ⌘Z doesn't bring the old text back.
- **`onHide` keeps text typed in the search since the hide.** Native notes whether the panel's text
  changed by typing since the last hide (`NSText.didChangeNotification`, which React Native's own
  changes to the field don't post). JS asks (`typedSinceHide()`) when it handles the event
  (`onPanelHide` in `ui.store.tsx`); if so it resets everything but the query. The answer is yes
  only after a hide that JS started from the search and that emptied its field. After every other
  hide `onHide` clears the query as it did before.

Escape in the emoji picker, the clipboard list and the scratchpad also goes back to the search at
once, before `onHide`. The handler now clears the query first (unless a result is showing), so the
search field that appears doesn't show the old text.

Otherwise the store isn't reset ahead of `onHide`, so what runs after `hideWindow()` in the Enter
and Escape handlers (item callbacks, say) sees the same state as before. One exception: with Enter,
a letter and Enter again while JS is stalled, the deletion can reach JS before the second Enter,
which then acts on an empty query (as Enter on an empty search does: opening the next meeting's
link, for one) where it used to run the item again.

The guard needs no count of events: the real app sends `onHide` twice per hide (hiding makes the
panel resign key, and `Panel.windowDidResignKey` hides again). Hiding a hidden panel changes
nothing in native, so the second event finds the same answer.

Not chosen: skipping the clearing when the panel is visible again (reopening without typing would
leave the old text), and clearing the store at the time of every hide (text typed just before
Escape can reach JS after it, and then nothing would clear it).

**Still exposed**, while JS is busy with the hide:

- **The search with a result showing** (calculator, unit, timezone, IP, flight). As before: the
  query stays over the hide, so text typed next lands behind it ("2+2x"). That change drops the
  result, and the late `onHide` can then wipe all of it.
- **Another screen than the search** (Enter in the file search, processes, translation, or ⌘Enter in
  the clipboard list; Escape or Enter in the emoji picker, Escape in the clipboard list or
  scratchpad). Text typed before Sol is back on the search can be lost. The old text doesn't come
  back.
- **Hides that native starts** (the hotkey, clicking away, and *Paste as JSON* run by a shortcut of
  its own while Sol is open). These are as before: the field isn't emptied as the panel hides, so new
  text can be wiped, or land behind the old text ("calx"), and text typed just before the hide can be
  there on reopening. Inserting an emoji was one of them until 2026-12-28 (*Inserting an emoji*,
  below).
- **A query recalled with Up** that hasn't been drawn yet when Escape hides Sol can be in front of
  what is typed next (by reading the code; not seen).
- **The emoji picker opened by its shortcut over a result**: the result is kept until the first letter
  typed in the picker reaches JS. If Enter gets there first, the field isn't emptied (by reading the
  code; not seen). The same goes for Escape.

Emptying the field for native's own hides isn't safe as it is: native can't tell the search field
from, say, a field in the settings, where deleting the text would save an empty setting. Also
unchanged: a hotkey pressed between a hide and the panel's own second hide would show the panel and
hide it again (by reading the code; not seen).

**Text an input method is still composing** (marked text) is dropped with the rest when JS starts
the hide. Checked once with marked text set by a throwaway hook in the bridge, not with a real input
method, and no test covers it: Escape left an empty field, and "saf" typed next was found. After a
hide by native it stays in the field: React Native doesn't change a field that has marked text.

**Regression proof:** `e2e/characterization/reopen.test.ts`, with a new launch knob (protocol 8),
`SOL_E2E_INPUT_AT_ONCE`: `key`, `type`, `show` and `hide` act when they arrive, as a user's input
does, so a test can reach the race. JS is kept busy after each key, and in a second app the main
thread too. The tests type, hide, reopen, type "saf", and hide the panel twice, as the real app
does. The race is only there if hiding, showing and typing land within the busy time, so on a very
slow machine they can pass without reaching it. `e2e-prove.sh` against the app without the guard
(8a9c1b6, the first with protocol 8) and against its first version (7cac493):

| Tests | Without the guard | First version | Now |
|---|---|---|---|
| Hidden from the search by Escape or Enter, "saf" typed next stays (4) | red | green | green |
| Emoji picker, scratchpad, file search, hotkey: no old text comes back (4) | green | red | green |
| Nothing typed (Escape, hotkey), and a calculator result (3) | green | green | green |

The first version kept the query after any hide, so there old text came back. The tests that are
green without the guard are in `e2e/tools/proof-exemptions.txt`.

Each half on its own, measured on the first version (787821f) with the three tests that start from
the search with only JS busy, 5 runs each:

| App | The three race tests |
|---|---|
| without the change | 0 of 15 pass ("calsaf" 10 times, empty 5 times) |
| only the emptying | 0 of 15 (empty) |
| only `typedSinceHide` | 0 of 15 ("calsaf") |
| both | 15 of 15 |

The panel is never key in the E2E build, so the second hide is the test's, not AppKit's.

### Inserting an emoji

Fixed on 2026-12-28 (branch `fork/10-emoji-race`). Under load the test "Enter in the emoji picker
leaves none of its text" could find "smisaf": the picker's old text in the search, with the new text
behind it.

**Cause.** `insertToFrontmostApp` hides the panel from native, and that hide left the field's text
where it was. An experiment (not committed) recorded the text changes, `onHide`, `setQuery` and the
renders; all 10 failing runs it recorded show the same order:

1. Enter inserts the emoji and native hides the panel; the picker's field still holds "smi".
2. Sol is shown again and "saf" is typed. The picker is still mounted, so its field now holds
   "smisaf". Fabric keeps the change until the main thread goes idle.
3. JS gets to `onHide`: the search is the current screen and the query is empty. React draws that
   later, in a task of its own, so the picker's field is still mounted.
4. The change arrives before that task: `onChangeText` of the picker's field sets the query to
   "smisaf", and the search then appears with it.

When the change reaches JS before `onHide`, `onHide` clears it; once the picker is gone, its field
should have nobody left to tell (by reading the code; passing runs weren't recorded). So it takes a JS
thread slow enough to draw the search only after the change arrives.

**Fix.** The hide of an insert treats the field as `hideWindow()` does. JS knows whether a
`MainInput` is on screen (`fieldOnHide`) and passes the answer along with the emoji, and
`PanelManager.hideWindow(emptyField:keepTyped:)` empties the field as the panel hides. What the field
sends after that is new text only. Without a `MainInput` (a settings field) nothing is emptied. After
an emoji inserted from the search (`:smi`, Enter) the same makes the new text stay, as after any other
Enter there; it was wiped before.

Pasting (*Paste as JSON*) with Enter needed no change: Enter hides Sol through `hideWindow()` first.
Run by a shortcut of its own, it is still exposed (above).

**Regression proof.** Two tests in `reopen.test.ts` fail without the fix on a quiet Mac too: Enter in
the emoji picker with JS busy for longer than the main thread ("smisaf"), and Enter on an emoji in the
search (the field was empty instead of "saf").

Under load (40 `yes` processes on 10 cores, load average up to about 125, nothing else building or
testing), one `bun test` with its own launch per run. With 12 `yes` processes the unchanged app passed
25 of 25, so that load proves nothing.

| Runs that passed | Without the fix | With the fix |
|---|---|---|
| "Enter in the emoji picker leaves none of its text", the test that was there ("the app and its main thread are busy") | 0 of 50 ("smisaf") | 50 of 50 |
| All of `reopen.test.ts` (12 tests) | 0 of 10: that test and the two new ones each time, the other nine passed | 10 of 10 |

## Timings

Measured on 2026-12-20 on the shared Mac (Apple Silicon, 10 cores) **while other sessions
were building and running their own e2e suites**, so they are noisy and slower than step 3's
quiet-machine numbers (~31 s a run, 161 ms median per test). The same suite on the unchanged
`main` took 77.7 s in the same conditions.

Three consecutive runs through `scripts/e2e-burnin.sh 3` (holding the lock; other sessions
were building, and had held the lock just before), 100 tests each, all passed:

| Run | Seed | Wall time | Median per test | Slowest test |
|---|---|---|---|---|
| 1 | 3784689700 | 35.9 s | 167 ms | 1.73 s |
| 2 | 2924039693 | 37 s | 167 ms | 2.21 s |
| 3 | 1598623472 | 38 s | 169 ms | 1.56 s |

Over the 300 tests: median 167 ms (step 3: 161 ms), slowest 2.2 s (the `@relaunch` test).
About 4 s of each run is `artifacts.test.ts` (its child run launches two apps; bun counts that
in the file's `beforeAll`, not in a test). The driver's command log costs 0.4 µs a command
(measured over 100,000). An earlier single run, while another session's burn-in ran at the
same time, took 73.9 s (median 393 ms), like `main`'s 77.7 s in such conditions.

After the review fixes (gathering after the test, one more artifacts test, the stricter checks),
one run through `scripts/e2e-run.sh` (no lock needed; load average 6 to 9 from other
sessions): seed 3167746421, 101 tests, all passed, 36.9 s, median 166 ms, slowest 1.68 s.
`artifacts.test.ts` now takes about 5 s (its fifth failure, and gathering slowed by 1 s on
purpose).

A 20-run burn-in of the round-1 fixes (`33a2820`, `scripts/e2e-burnin.sh 20`, holding the
lock, other sessions busy): all 20 runs passed, 101 tests each, 36 to 50 s a run (median 39 s),
median per test 156 to 231 ms, slowest test 3.6 s. Its log is not kept in the repository.

**The final burn-in**, of the reviewed code (`90eb357`, `scripts/e2e-burnin.sh 20`, holding the
lock, the Mac quieter): all 20 runs passed, 2020 of 2020 tests (101 per run), 34 to 35 s a run,
median per test 150 to 164 ms, slowest test 1.68 s (the `@relaunch` test). Seeds, in order:
3569107379, 4129638263, 1833535136, 1437101458, 103349163, 1043513577, 2979092184, 2990629908,
2709111234, 3805709840, 3438166711, 3226580006, 681406120, 3381117900, 1635376410, 4206679826,
2928027471, 3794424483, 2901238989, 3636187459.

With the settled fix (102 tests), `scripts/e2e-burnin.sh 3` holding the lock: all 3 runs
passed (seeds 557154011, 1739652434, 2780470213), 37 to 38 s a run, median per test 157 to
181 ms, slowest test 1.7 s: the same as before the fix within the noise. `settled.test.ts`
adds about 2 s (its own launch and the 300 ms busy windows).

With the input order as well (103 tests, `c0a175f`), `scripts/e2e-burnin.sh 3` holding the
lock: all 3 runs passed (seeds 3955338980, 2374582549, 4003072412), 39 to 40 s a run, median
per test 153 to 158 ms, slowest test 2.3 s. Another session's 20-run burn-in had just ended;
the load average was about 4.

**The final burn-in of the settled fix** (`f48dc78`, the reviewed code; later commits are docs
only), `scripts/e2e-burnin.sh 20` holding the lock: all 20 runs passed, 2060 of 2060 tests (103
per run), 38 to 42 s a run, median per test 151 to 164 ms, slowest test 2.1 to 2.3 s
(`settled.test.ts`'s busy windows and the `@relaunch` test). Seeds, in order: 3668304210,
3565061466, 1470008872, 1638798815, 2654276730, 2487213042, 481590740, 3351423951, 3700162377,
2789965156, 3992438576, 2560114291, 927515160, 1835606626, 574078036, 2759540463, 342699755,
2939953304, 231809837, 1339013867.

With the search-flake fix (109 tests, coverage on as on `main`), `scripts/e2e-burnin.sh 3`
holding the lock: all 3 runs passed (seeds 444117564, 3376112277, 1230362082), 78 to 81 s a
run, median per test 335 to 363 ms, slowest test 3.3 s. The Mac was slow that evening: two
other sessions' 20-run burn-ins of `main`-based code (105 tests) took 59 to 93 s a run, median
243 to 407 ms, in the hour before. Per command, measured the same evening (20 rounds, median):
`key` 1.7 ms, `type` 7 ms, `hide` 3.8 ms, `show` 23 ms (its settle), `settled` 15 ms.

`hide` settles like every other command, and settling is cheap here: on react-native-macos 0.81
a "frame" is not a display frame. `RCTTiming` puts its timers in background mode at launch
whenever the app isn't hidden (`React/CoreModules/RCTTiming.mm:137`, the macOS branch of the
check), so each `requestAnimationFrame` is a ~1 ms `NSTimer` on the JS thread, the same with the
panel shown or hidden. Measured with a throwaway probe (not committed): rAF gaps 0.8 to 1.4 ms
with the panel visible and hidden alike, the bridge's two-frame settle 2.0 ms either way; and
right after `hide` replies the search field is already empty (5 of 5), so `onHide`'s render has
landed. What a settle waits for is the JS queue, not the screen: a callback queued ~1 ms later
runs after everything queued before it, twice (bridge.ts, `settle`). Where `show`'s extra 20 ms
goes (bringing the panel front, `onShow`'s render) wasn't measured.

The gate (`e2e-gates.sh`) takes about 5 s, most of it the tooling's tests (57); `e2e-run.sh` adds
about 0.1 s around `bun test` (the sweep's `ps`, the quarantine check).

## Still open

Step 7 runs the gates and the wrapper in CI ([`e2e-step7.md`](e2e-step7.md), Part 2). A flake
found there still needs a person (or an agent)
to open the issue and the quarantine entry; nothing files them automatically.

Known limits of the checks:

- `asserts` can't see assertions in other modules (tests import only the driver), whether the
  branch holding the assertion runs, an `expect` whose promise isn't awaited, or whether a
  driver read inside `expect(…)` is what the matcher checks (`expect((await sol().tree(), 1))`
  passes); tests made by `test.each` or in loops are named by their template.
- `seams` matches the patterns above; test-mode code written another way (reading the bundle
  id, say) needs a new pattern.
- `patterns` checks the driver for skips only (its `click` legitimately retries), and not
  `e2e/tools/`, whose fixtures hold what the checks reject.
- `patterns` reads raw lines: a comment that spells out a forbidden pattern (`test.only`,
  `test.each`, the word `retry` in a test) is flagged too; reword the comment.
- `assertion-exemptions.txt` isn't checked against the tests that exist: an entry for a test
  that was renamed or removed stays in the list silently (and would exempt a new test of that
  name). Prune it by hand when a listed test changes.
