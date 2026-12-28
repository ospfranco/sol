# Spec 0, step 4: coverage map and change-based selection

Done on 2026-12-20. Step 4 of [spec 0](specs/00-e2e-test-suite.md) (§ D, wired as § G asks);
step 3 is in [`e2e-step3.md`](e2e-step3.md). The contract is
[`e2e/PROTOCOL.md`](../../e2e/PROTOCOL.md), now version 5.

## Result

- **Per-test coverage, JS and native.** The E2E build counts what runs: istanbul counters in
  every JS module under `src/` (`src/testing/` left out), LLVM coverage in the app's own Swift
  and Objective-C (`macos/sol-macOS/`, not the pods). **Protocol 5** adds `coverage`: the JS
  files run since the last reset, and the native raw profile written where the driver asks
  (`PROTOCOL.md` → *Coverage*). The app exits with `_exit`, so nothing relies on the profile
  runtime's dump at exit.
- **The driver collects it only when asked:** with `SOL_E2E_COVERAGE_DIR` set, `setupSol`
  records what the app ran at launch and in each test (its reset included), and what a test
  ran before a `relaunch()` (`e2e/driver/coverage.ts`). Without it the hooks return at once.
- **The map** (`build/e2e-coverage/map.json`, gitignored, per worktree): for every test file,
  the files its app ran at launch and, per test (full name, as `bun test -t` sees it), the
  repo-relative source files it ran. Rebuilt by every passing full run, with the commit it
  was built at and the files that were uncommitted then. Today: 90 tests,
  84 source files (53 JS, 31 native).
- **`scripts/test-affected.sh`** (logic in `e2e/affected/`) runs what a change can affect and
  prints why each test runs; a full run when the change needs one.
- **`scripts/check.sh`** calls it in one line: the affected e2e tests and the burn-in of new or
  changed tests that aren't proven stable yet are part of "done".
- **`--changed-tests`** lists the new or changed tests since the base, for the red→green proof
  (`check.sh --prove`, Phase 2; below).

## Using it

```sh
./scripts/test-affected.sh --plan        # what would run and why; runs nothing
./scripts/test-affected.sh               # unit + affected e2e + burn-in (builds the E2E app)
./scripts/test-affected.sh --full        # everything, and rebuild the map
./scripts/test-affected.sh --no-build    # test the E2E app already in build/
./scripts/test-affected.sh --base HEAD   # only the uncommitted changes
./scripts/test-affected.sh --changed-tests
./scripts/check.sh                       # all checks, these included
```

- **Changes** are the diff against the merge base with `origin/main` (or `--base <ref>`),
  plus staged, unstaged and untracked files. A rename counts as a delete and an add.
- **It needs `origin/main`** (or `--base`): CI must fetch it, and in a shallow checkout
  without the merge base the script exits 2.
- **The E2E app** is built with `scripts/e2e-build.sh` unless the last build made by this
  script had the same inputs (`build/e2e-coverage/build-stamp.json`: a hash of `src/`,
  `macos/`, the JS build config, `package.json`, `bun.lock`, `patches/`, the build script,
  and the app's timestamp). With `$SOL_E2E_APP` set, that app is tested and never built
  (no app at that path is a failure).
- **`check.sh --no-build`** skips both builds: e2e runs against the E2E app already in
  `build/` (with a warning if it may be older than the changes) or, if there is none, is
  skipped, which the last line says; with `--full` that fails. A full run then collects no coverage and doesn't rebuild the map
  unless the app is the one this script last built from the same sources (never with a
  `$SOL_E2E_APP` app); the plan says which. Use it for a quick pass; "done" needs a check
  without it.
- In `check.sh` the unit tests run in full in check.sh's own first step, so the script leaves
  them out there (`--check`); on its own it runs `bun test --changed=<base> src`.
- **Reading the output:** each changed file gets a note (`app code`, `docs`, `test file: 2 new
  or changed`, `app code, not in the map`, …); each selected test is listed under its file
  with `← reasons` (`smoke`, `runs src/lib/translator.ts`, `new or changed`, …); a full run
  lists what forced it. Then the command that runs, exactly (`scripts/e2e-run.sh …`, see
  *With step 5* below).
- **The burn-in** follows the affected run and lists each test with how far it is (`← new or
  changed, 12 of 20 passes`, `← failed since, 0 of 20 passes`), and how many new or changed tests
  it skips because they are proven stable. The affected run's passes count, so only the missing
  ones run. If the affected run failed there is no burn-in: the check is red already. The rules:
  [`e2e-step5.md`](e2e-step5.md) → *Proving a test stable*.

### How it decides

| A changed file | Means |
|---|---|
| `src/**`, `macos/**` (app code) | The tests whose coverage contains it, and every test of a file whose app ran it at launch. **Full run** if no test ran it (not in the map). |
| `package.json`, `bun.lock`, `bunfig.toml`, `mise.toml`, `babel/metro/tailwind.config.js`, `app.json`, `index.js`, `tsconfig*.json`, `patches/`, `macos/Podfile*`, `*.pbxproj`, `*.xcscheme`, `*.xcconfig`, `e2e/driver/`, `e2e/fixtures/`, `e2e/affected/`, `e2e/tools/` (step 5's guard-rails, run wrapper and their tests), `e2e/quarantine.json`, other `e2e/*.ts` helpers, `macos/sol-macOS/Testing/`, `src/testing/`, `scripts/test-affected.sh`, `scripts/e2e-build.sh`, `scripts/e2e-run.sh`, `scripts/e2e-burnin.sh`, `scripts/e2e-gates.sh` | **Full run** (build or test infrastructure). |
| `bunfig.toml` that only removes `e2e/acceptance/spec-0N.test.ts` lines | Not a full run: those files' tests become changed tests (run, and burned in until stable). |
| `e2e/**/*.test.ts` | Its new or changed tests run, and are burned in until stable; a change outside the tests (imports, helpers, the fixture) counts for every test in the file. Edits of comments or layout only don't count, anywhere in the file. A file `bunfig.toml` ignores isn't run. |
| `*.md`, `docs/`, `LICENSE`, `Header.jpg` | Nothing (docs). |
| `src/**/*.test.*`, `src/**/*.d.ts`, anything else (`.github/`, `biome.json`, other scripts) | Nothing for e2e (unit tests pick up their own). |

Then: **always the `@smoke` set**, and the tests that failed since they were last stable (`← failed
since it was last stable`); **full run** also when there is no map yet, its commit
isn't in the repository, or a commit message in `base..HEAD` says `[full-e2e]`. **Changes
since the map was built** count as well (`git diff <map commit>` and the files uncommitted
when it was built): app code there is intersected with the map like the branch's own
changes, tests changed there run (`← changed since the map was built`, not burned in, not
in `--changed-tests`: they aren't the branch's; also in a test file the branch changed
too), infrastructure there is a full run. With app code changed, also every test of a file
that collects no coverage (`launch.test.ts`, `spike.test.ts`, `first-launch.test.ts`: they launch their own apps;
`artifacts.test.ts` has none)
and every test the map doesn't know yet. A full run rebuilds the map when it passes.
Docs-only changes run the smoke set alone; with a map older than `main`, tests changed on
`main` since the map was built run too (the plan says why).

## Three real cases

From `--plan` on this branch's head (this file not yet committed, so it shows as a docs change),
map built at `c42cfda` (plus this file, uncommitted then), with one uncommitted edit
each and `--base HEAD`, so only that edit and this file count (output as printed, lists cut where
marked).

**A code change** (a comment added to `src/lib/translator.ts`):

```
== affected tests (scripts/test-affected.sh; docs/fork/e2e-step4.md)
base c42cfdabd; map built at c42cfdabd (with uncommitted changes) on 2026-12-20 13:41 UTC
changes (2):
  docs/fork/e2e-step4.md  docs
  src/lib/translator.ts   app code
run: 19 of 97 e2e tests in 10 files
  e2e/characterization/calculator.test.ts
    calculator an expression shows its value above the results, with the expression @smoke  ← smoke
    copying a result Today: Enter copies the value with the expression, toasts and hides (spec 2) @smoke  ← smoke
  e2e/characterization/clipboard.test.ts
    clipboard history copies are listed newest first; Enter pastes the selected one and hides @smoke  ← smoke
  e2e/characterization/emoji.test.ts
    emoji picker search by name; Enter inserts the selected emoji and hides @smoke  ← smoke
  e2e/characterization/file-search.test.ts
    file search finds files and folders by name, sorted by name; Enter opens the first @smoke  ← smoke
  e2e/characterization/network.test.ts
    translate ⇧Enter translates the query into both languages; Enter copies the selected one @smoke  ← smoke; runs src/lib/translator.ts
    translate Down wraps around the two results  ← runs src/lib/translator.ts
  e2e/characterization/quick-links.test.ts
    quick links a quick link is listed by name and Enter opens its link @smoke  ← smoke
  e2e/characterization/search.test.ts
    app search and launch an app is listed by name; Enter opens it and hides Sol @smoke  ← smoke
    keyboard navigation Down and Up move the selection; Enter runs the selected row @smoke  ← smoke
    web-search fallback Enter with no results searches the web with Google and hides Sol @smoke  ← smoke
  e2e/characterization/window-manager.test.ts
    window manager halves and full screen @smoke  ← smoke
  e2e/launch.test.ts
    the fixture's clock holds from launch, before any reset  ← collects no coverage (launches its own apps); code changed
  e2e/spike.test.ts
    spike the panel shows without becoming key or activating the app  ← collects no coverage (launches its own apps); code changed
    spike 2+2 typed through the key handler shows 4  ← collects no coverage (launches its own apps); code changed
    spike a second instance is independent  ← collects no coverage (launches its own apps); code changed
    spike Enter copies the result to the app's own clipboard and hides  ← collects no coverage (launches its own apps); code changed
    spike Escape goes through the native key handler  ← collects no coverage (launches its own apps); code changed
    spike neither instance ever became the frontmost app or got a key window  ← collects no coverage (launches its own apps); code changed
burn-in: no new or changed tests
```

**An unmapped file** (a comment added to `src/lib/weather.ts`, which no test runs; it isn't
even in the bundle today):

```
== affected tests (scripts/test-affected.sh; docs/fork/e2e-step4.md)
base c42cfdabd; map built at c42cfdabd (with uncommitted changes) on 2026-12-20 13:41 UTC
changes (2):
  docs/fork/e2e-step4.md  docs
  src/lib/weather.ts      app code, not in the map
run: all 97 e2e tests, and rebuild the map. Full run because:
  src/lib/weather.ts is not in the map
burn-in: no new or changed tests
```

**Docs only** (a line added to `docs/fork/analysis.md`):

```
== affected tests (scripts/test-affected.sh; docs/fork/e2e-step4.md)
base c42cfdabd; map built at c42cfdabd (with uncommitted changes) on 2026-12-20 13:41 UTC
changes (2):
  docs/fork/analysis.md   docs
  docs/fork/e2e-step4.md  docs
docs only: smoke only
run: 11 of 97 e2e tests in 8 files
  e2e/characterization/calculator.test.ts
    calculator an expression shows its value above the results, with the expression @smoke  ← smoke
  … (the other 10 @smoke tests, as in the first case)
burn-in: no new or changed tests
```

Two more, cut to the lines that differ: a comment in `src/lib/SolNative.ts`, which every
file's launch runs, selects `97 of 97 e2e tests in 14 files` (`← launch runs
src/lib/SolNative.ts`) without a full run; and the code case with `src/lib/translator.ts`
added to the map's uncommitted files by hand (as if it had changed after the map was built)
and not edited now prints it under `also changed since the map was built (1)` and selects
the same 19 tests.

## For `check.sh --prove` (Phase 2)

```sh
./scripts/test-affected.sh --changed-tests [--base <ref>]
```

prints one line per new or changed test since the base (default: the merge base with
`origin/main`; the working tree counts), and nothing else, sorted by file in source order:

```
<file>\t<full test name>\t<bun test -t pattern>
```

- `<file>` is repo-relative; `<full test name>` is the `describe` names and the test's,
  joined by spaces, as bun reports it. A part computed at run time keeps its source
  (`spec 1: calculator separators ${query} shows ${value}`), and the pattern matches it with
  `.*` there.
- `<bun test -t pattern>` is an anchored regular expression for that test alone.
- It lists the tests of acceptance files a `bunfig.toml` change turns on (all of them), and
  every test of a file changed outside its tests. Files `bunfig.toml` still ignores and
  deleted tests aren't listed. Exit status 0 (2 if git fails).

Built in step 7, a little differently: [`e2e-step7.md`](e2e-step7.md) → *The proof*. The plan was:
`--prove` should, for each line, run `bun test <file> -t '<pattern>' --path-ignore-patterns=`
(the empty ignore list lets it run an acceptance file the base's `bunfig.toml` still
ignores) once with `SOL_E2E_APP` pointing at an E2E build of the base commit, expecting a
failure, and once against the head's build, expecting a pass. Two things to handle there:
a base build that speaks an older protocol fails at `hello`, which is the wrong kind of
failure (check the reason); and acceptance tests that already pass on the base (step 3
lists them) aren't new behaviour and can't go red.

## With step 5

Step 5 (anti-flake gates, failure artifacts; [`e2e-step5.md`](e2e-step5.md)) landed on `main`
first; this branch was rebased onto it. How the two fit:

- **Every e2e run of the selection goes through `scripts/e2e-run.sh`:** the selected tests,
  the full run that rebuilds the map (`--artifacts build/e2e-coverage/run`, so its JUnit
  reports land next to the coverage records) and the burn-in (`--rerun-each <missing passes>`). So they
  run in random order with a printed seed, without retries, with quarantined tests apart and
  with failure artifacts, like the gate's and `e2e-burnin.sh`'s runs. The selection's
  `-t '^(?:…)$'` passes through: with a quarantine the wrapper wraps it in a lookahead
  (`^(?!…)(?=.*(?:<ours>))`), which still anchors at the start.
- **`check.sh`** runs step 5's gates (`== e2e gates`) before the builds, and this step's line
  stays last: the selection runs once the gates passed.
- **Records are named** by the preload (above), so the map doesn't depend on test order.
- **A `bun test` that a test starts itself** (`artifacts.test.ts` runs fixtures in a child
  run) inherits `SOL_E2E_COVERAGE_DIR` but collects nothing: the bun process that asked
  for coverage claims it (`SOL_E2E_COVERAGE_OWNER`, its pid) in the preload, before any test
  file loads. Claiming it when the driver first loads wasn't enough: in random order
  `artifacts.test.ts`, which doesn't load the driver, can run first, and its child run then
  claimed the collection and wrote records for no test of the run, so the map build failed
  (about one full run in 15). `e2e/tools/affected.test.ts` runs a driver-less fixture that
  starts a child run first and checks that only the parent collects.
- **Quarantined tests never gate the map either.** A quarantined test that fails or times
  out (bun kills its app, so it leaves no record) is left out of the map on both sides of
  the match, so the map is still written and the test counts as "not in the map yet" (any
  code change selects it). A quarantined test that passes is mapped like any other.
- **Kinds of step 5's files:** `e2e/tools/` (gates, run wrapper, quarantine, their tests and
  fixtures), `e2e/quarantine.json` and the three `scripts/e2e-*.sh` are infrastructure (a
  full run); `e2e/driver/artifacts.ts`, `preload.ts` and `sweep.ts` are under `e2e/driver/`,
  so they are too. `e2e/artifacts.test.ts` is an e2e test like any other (it collects no
  coverage, so every code change selects it). `bunfig.toml`'s new lines don't change the
  exception: only removing `e2e/acceptance/spec-NN.test.ts` lines turns files on, anything
  else is a full run.
- **Gate entries this branch adds:** `e2e/tools/assertion-exemptions.txt` lists
  `protocol.test.ts > coverage > refuses a profile path that isn't absolute` (it asserts the
  bridge's error reply, like the two protocol tests already listed). The seams list needs
  nothing new (`E2ECoverage.swift` and `src/testing/coverage*` are in the test-mode folders).
- **`[acceptance-change]`:** this branch changes `e2e/driver/` (the coverage hook; in
  step 5's files, the test's name parts in `preload.ts` and `artifacts.ts` →
  `lastTestParts()`, and the preload loading `coverage.ts`) and `e2e/tools/` (the moved
  tests, a fixture, the exemption), so the `acceptance` gate wants the tag; the commits that
  change them carry it, and the change needs the maintainer's OK as step 5's docs say.

Measured after the rebase (`eae3651`, holding the lock, load 3.5 to 6.5):

| | Result |
|---|---|
| `./scripts/check.sh` | passed in 189 s: gates (103 tooling tests), debug and E2E builds, full run through `e2e-run.sh` (103 tests, 46.0 s, median 200 ms; map rebuilt from named records: 90 tests, 84 files), burn-in of `protocol.test.ts` (540 of 540, 115.5 s) |
| `./scripts/e2e-burnin.sh 20` (the instrumented E2E build, acceptance excluded) | all 20 runs passed, 2060 of 2060 tests (103 per run), 39 to 41 s a run (796 s in all), median per test 179 to 194 ms, slowest test 1.85 s |
| After review round 4 (`8aabfc0`): `./scripts/check.sh` | passed in 266 s (load 4.9 to 6.4): full run 65.7 s, map rebuilt, burn-in of `protocol.test.ts` 540 of 540 |
| After review round 4: 20 full runs collecting coverage in random order, each building the map (wrapper and map build as `fullRun` does them) | 20 of 20 maps written, no stray records (104 records each). Ten seeds put `artifacts.test.ts` first (7, 8, 16, 19, 44, 62, 65, 77, 78, 91; the case that made about one map build in 15 fail), ten were random. 40 to 53 s a run, load 2.4 to 8.4 |
| After review round 4: `./scripts/e2e-burnin.sh 20` | all 20 runs passed, 2060 of 2060 tests, 39 to 47 s a run (800 s), median per test 181 to 203 ms, slowest test 1.81 s |
| The `translator.ts` case, run (`--base HEAD --no-build`) | 25 of 103 tests in 11 files (now also the six of `artifacts.test.ts`, which collects no coverage), 18.8 s, all passed |

## Decisions and deviations

- **Coverage is always on in the E2E build**, not a separate instrumented build. Measured
  below: it costs about 5 s (+15 %) of a ~35 s full suite, +25 % of the per-test median and
  about 4 s on a build, so one build serves normal runs and map rebuilds alike, and a full run
  never needs a second, cold build (a separate derived-data directory would rebuild every pod
  first). What the E2E configuration sets in `project.pbxproj`: `CLANG_COVERAGE_MAPPING = YES`
  (Xcode's own coverage switch: `-profile-generate -profile-coverage-mapping` for Swift,
  `-fprofile-instr-generate -fcoverage-mapping` for clang, the profile runtime at link time,
  for the app target only), `SOL_E2E_COVERAGE` (compiles the calls into the runtime) and
  `BUNDLE_CONFIG` (React Native's bundle script then uses
  `src/testing/metro.coverage.config.js`). Debug and Release don't change: check.sh's `SOL_E2E`
  check and its "no bridge in the debug build" check still pass.
- **JS instrumentation through its own Metro config**, not `babel.config.js`: the config wraps
  `metro.config.js` and swaps in `src/testing/coverage-transformer.js` (React Native's Babel
  transformer plus `babel-plugin-istanbul` for `src/`), so no upstream file changes.
  `babel-plugin-istanbul` is a dev dependency, pinned to 6.1.1, the version `babel-jest`
  already brought: one line in `package.json` and one in `bun.lock` (the root's
  dependencies; the package itself was already in the lock). A first try with
  `bun add -d` re-hoisted unrelated packages in `bun.lock` (`js-yaml` 4 → 3), so the lock
  line was added by hand; `bun install --frozen-lockfile` and a plain `bun install` accept
  it and leave the lock as it is.
- **The instrumented bundle has a Metro cache of its own** (`build/metro-cache/coverage`; the other
  builds use `build/metro-cache/app`). Metro's cache key leaves out `babelTransformerPath`
  (NativeWind's transformer has no `getCacheKey`), and the cache used to live in `$TMPDIR`, shared
  by every Sol build on the Mac: the first instrumented build came out with only 30 of its 78
  `src/` modules instrumented. What keeps the kept cache correct is in `metro.config.js`.
- **Native files from functions:** one `llvm-cov export` gives each instrumented function's
  file; each test's profile then needs only `llvm-profdata show --covered` (file-local
  functions carry their file in their name). That takes the map build from about 1.5 s per
  test (`llvm-cov export` per profile) to under half a second for the whole run.
- **Which test a record belongs to:** bun gives an `afterEach` no test name, but step 5's
  preload (`e2e/driver/preload.ts`) notes each test's name parts, so a test record carries
  the full name as `-t` sees it (`artifacts.ts` → `lastTestParts()`, joined by spaces, so a
  ` > ` inside a name stays as it is). The map build checks the records of each file against
  bun's JUnit report: the same tests, each as often as it ran; otherwise the map isn't
  written (it must never name the wrong test). That holds in step 5's random order, where
  pairing by order would depend on the report listing tests as they ran. (The first version
  paired by order, before step 5 was in.) Only a passing full run writes the map. The
  driver finds the test file on the stack; a record it can't place (`relaunch()` called
  through an async helper, say) fails the map build instead of being dropped.
- **The app runs in its config root.** The LLVM profile runtime creates an empty
  `default.profraw` in the working directory at launch; the driver now starts the app with
  its config root as working directory (`PROTOCOL.md` → *Launching*), so nothing lands in the
  repo.
- **Selection is per test, not per file.** The map has test granularity, and a test file
  holds tests of many areas (`search.test.ts` has 17), so a file-level selection would run
  most of the suite for most changes. One `scripts/e2e-run.sh <files> -t '^(?:…)$'` runs
  the selected tests; a name shared by two selected files runs in both (a harmless extra).
  bun still launches one app per file that has a selected test, which dominates small
  selections.
- **Launch coverage.** What the app runs while starting (module top levels, store
  constructors, listeners being registered) runs once per file, before any test, so it
  can't be put on one test. The map keeps it per file, and a changed file the start ran
  selects every test in that test file: each of them runs on what the start set up. The
  `@relaunch` test's second start counts as a launch of its file too. A first version
  left a launch file out when some test also ran it after a reset; that silently dropped
  the tests that depend on its start-up part (39 of the 54 launch files are also run per
  test). Measured on the map at `643cb55` (90 tests, 84 files), counting what the map
  selects for a change to one file: 37 files select more, on average 64.0 tests instead of
  56.8 (median 90 instead of 87), and 54 files instead of 17 select every mapped test. Most
  start-up files already selected nearly everything; the big differences are
  `src/lib/SolNative.ts` (11 → 90), `src/stores/systemPreferences.tsx` (16 → 90),
  `src/stores/items.tsx` (40 → 90) and `macos/sol-macOS/views/Panel.swift` (47 → 90).
  Line-level coverage would win most of that back (*Still open*).
- **A map from an older tree.** The map is only as good as the tree it was built from: if
  `main` is merged in after it was built and its changes make a test run a file the branch
  then changes, the diff against the new merge base doesn't show `main`'s changes. So the
  code changed since the map's commit (and its uncommitted files) counts too: a test that
  ran any file changed since can run differently now, so it is selected. The same holds for
  a test whose own body changed since (it may run other files than the map says), so those
  tests run as well, also in a test file the branch changed too (there, the tests changed
  since the map that aren't the branch's own new or changed ones); a test file uncommitted
  when the map was built counts in full. That keeps a selection after merging `main`
  (rather than a full run every time), and a full run
  rebuilds the map anyway. Infrastructure changed since the map, or a map commit the
  repository doesn't have, is a full run. No map is written from an app that may be older
  than its sources (`--no-build` with a changed tree, or `$SOL_E2E_APP`), and such a full
  run doesn't ask for coverage (an app without it still passes).
- **`e2e/fixtures/` changes run everything**: a fixture is input to every test that uses it,
  and the map doesn't record which fixture files a test read.
- **`bun test --changed=<base>`** (bun 1.4.5) runs the test files that import a changed file,
  directly or not, comparing against `<base>` with commits, staged, unstaged and untracked
  files (checked with a commit and an uncommitted edit to `src/lib/clock.ts`). That is what
  spec 0 asks, so it is used as is.
- **New and changed tests** come from the test files' source (TypeScript's parser,
  `e2e/affected/tests.ts`): a test is new or changed when its call's text differs from the
  base's; a change outside the tests counts for all of them. `test.each`, `test.if`,
  `test.skipIf` and `describe.each` are read as tests too; a `.each` name's placeholders
  (`%s`, `$name`) match anything in the pattern, as a computed part does.
- **The selection's own tests** (`e2e/tools/affected.test.ts`, 46 tests, no app; the map
  intersection and the drift rules are pure functions, `mapSelection` and `driftEffects`)
  live with step 5's tooling tests: `bunfig.toml` keeps `e2e/tools/*.test.ts` out of
  `bun test e2e`, the `tools` gate runs them, and step 5's `patterns` and `asserts` checks
  skip `e2e/tools/` (these tests import the selection, not the driver, and spell out
  `test.each` in parser fixtures). The table of path kinds is a loop, not `test.each`: the
  preload hands bun's modifiers on unbound, and `test.each` throws under it.
- **Protocol 4 → 5.** Step 5's settled fix landed first as version 4, so `coverage` is
  version 5, with its own line in `PROTOCOL.md`'s version notes. Other tracks that add bridge
  commands bump the version too; whichever lands later takes the next number (it lives in
  `E2EBridge.swift` and `e2e/driver/index.ts`); expect a merge conflict there.
- Upstream files: `package.json` and `bun.lock` (one line each, the dev dependency). Fork
  hot spots: `E2EBridge.swift` (protocol 5, one `case`),
  `src/testing/bridge.ts` (one handler), `e2e/driver/index.ts` (protocol 5, the hooks in
  `setupSol` and `relaunch`, the working directory), `project.pbxproj` (the new file and three
  settings of the E2E configuration), `check.sh` (one line).

## Timings

Measured on 2026-12-20 holding the shared burn-in lock, Apple Silicon, 10 cores, on a Mac
other sessions kept building on; load average (1 min) in brackets. "Plain" is this branch's
E2E build with the three coverage settings taken out of `project.pbxproj`; the plain suite
has one expected failure (the `coverage` protocol test needs an instrumented build). Two lock
sessions (13:38 and 14:18); runs at load 59 and 93 are left out of the comparison and listed
as such, and a second plain/instrumented pair at load 12 and 20 (50 s and 77 s) is left out.

| | Plain E2E build | Instrumented (this step) |
|---|---|---|
| Build, app target rebuilt (a Swift flag changed) | 31 s (5.9) | 32 s (9.7) |
| Build, nothing changed (the bundle is always rebuilt) | 23 s (8.0) | 27 s (9.8) |
| JS bundle | 5.08 MB | 5.57 MB |
| Full suite, `bun test e2e` (97 app tests and 28 selection tests) | 35.8 s (7.4), 34.3 s (6.1), 32 s (5.1) | 40.2 s (6.5), 40 s (7.0); 82 s at load 59 |
| Per-test median, 97 app tests | 184 ms, 174 ms, 166 ms | 225 ms, 232 ms; 473 ms at load 59 |
| Full suite collecting coverage (`SOL_E2E_COVERAGE_DIR`, the map's full run) | | 40.2 s, median 210 ms (~5, in `check.sh`); 114 s at load 93 |
| Map build from a run (104 records: 13 launches, one of them a relaunch; 1 part; 90 tests) | | 0.2–0.45 s |

So coverage costs the normal suite about 5 s (+15 %) of wall time and 40–50 ms (+25 %) of
per-test median, and a build about 4 s (istanbul in the bundle); collecting it costs nothing
measurable on top. Both stay well inside spec 0's limits (under 2 minutes, median under
0.5 s), which is why it is always on.

Other runs:

| | Result |
|---|---|
| Burn-in, `bun test e2e --rerun-each 20` (acceptance excluded) | 2500 of 2500 passed (125 × 20), 807 s; load went from 93 to 4 during it; no new crash report |
| `./scripts/check.sh` on this branch | passed in 243 s (4), in 201 s (4.8) at `643cb55` and in 254 s (4.7) at `c42cfda` (full run 126 tests, 51.8 s; burn-in 540 of 540): debug build, E2E build, full run and map (125 pass, 40.2 s), burn-in of `protocol.test.ts` (540 of 540, its imports changed so all 27 tests count as changed) |
| A one-file change (`src/lib/translator.ts`, 19 tests in 10 files) | 22.8 s (10–25): most of it is ten app launches (bun starts one per file with a selected test) and the spike's instances |
| Docs only (the 11 `@smoke` tests, 8 files) | about 10 s (step 3's smoke timing) |

## Still open

- Line-level selection (istanbul and LLVM both know lines) would tell a change to a file's
  start-up code from one in a function a test runs, and select less for big files like
  `ui.store.tsx`; now that launch files select their whole test file, it would also take
  start-up files like `SolNative.ts` back from every test to the few that call the changed
  function.
- The map is per worktree and starts empty, so a new worktree's first check is a full run.
  In CI, `main` rebuilds it and branches restore it ([`e2e-step7.md`](e2e-step7.md), Part 2).
- One flake seen: `calculator.test.ts` "decimal points and decimal commas that are unambiguous"
  got no result for `1,5 + 1` once, in the plain build at load 12 (step 3's test and driver,
  unchanged here). It passed in every other run, including the 20× burn-in. Found since: it is
  the settled race, fixed in step 5 ([`e2e-step7.md`](e2e-step7.md) → *The calculator flake*).
- The timings above are few samples on a shared, busy Mac; repeat the plain vs.
  instrumented comparison on a quiet machine (or in CI) before relying on the exact cost.
- Small selections are dominated by app launches (one per selected file, ~0.8 s) and by
  `launch.test.ts` and `spike.test.ts`, which run on every code change because they collect
  no coverage. Collecting it there (they call `Sol.launch` themselves) would let the map
  decide for them too.
